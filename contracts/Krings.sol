// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, externalEbool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Krings - a four-seat heist with one secret traitor
/// @notice Roles, job moves and votes stay encrypted. Only job results, the accused seat
///         and (after the game ends) the traitor are ever made public.
/// @dev Seats with address(0) after the start are bots played by the contract itself.
contract Krings is ZamaEthereumConfig {
    uint8 public constant SEATS = 4;
    uint8 public constant JOBS = 3;
    uint8 public constant NOBODY = 4;
    uint64 public constant TURN_TIME = 10 minutes;

    enum Phase {
        Lobby, // waiting for players
        Team, // leader picks two seats
        Job, // the two seats secretly help or sabotage
        JobReveal, // job result waits for its decryption proof
        Vote, // everyone votes in secret
        FinalReveal, // traitor and accused wait for their decryption proof
        Done
    }

    /// @dev Everything in here is public by design.
    struct Table {
        address[4] players;
        uint8 joined;
        Phase phase;
        uint8 job; // 0..2
        uint8 failedJobs;
        uint8 acted; // bitmask of seats that acted in this phase
        uint8[3] teams; // bitmask of seats sent on each job
        uint8 sunk; // bitmask of failed jobs
        uint8[4] suspicion; // failed jobs each seat has been on
        uint64 deadline;
        uint8 traitor; // set when Done
        uint8 accused; // set when Done, NOBODY on a tie
        bool crewWon;
    }

    /// @dev None of these are ever readable by anyone except where noted.
    struct Secrets {
        euint8 traitor; // public once the game ends
        ebool[4] isTraitor; // readable by the seat's own player
        ebool jobSunk; // public once the job closes
        euint8[4] tally; // never revealed
        euint8 accused; // public once voting ends
    }

    uint256 public gameCount;
    mapping(uint256 => Table) private _tables;
    mapping(uint256 => Secrets) private _secrets;

    event GameCreated(uint256 indexed id, address indexed host);
    event Joined(uint256 indexed id, uint8 seat, address player);
    event Started(uint256 indexed id);
    event TeamChosen(uint256 indexed id, uint8 job, uint8 team);
    event Acted(uint256 indexed id, uint8 seat);
    event JobClosed(uint256 indexed id, uint8 job, ebool result);
    event JobResolved(uint256 indexed id, uint8 job, bool sunk);
    event VotingStarted(uint256 indexed id);
    event FinalRevealReady(uint256 indexed id, euint8 traitor, euint8 accused);
    event GameOver(uint256 indexed id, bool crewWon, uint8 traitor, uint8 accused);
    event Said(uint256 indexed id, uint8 seat, string message);

    error WrongPhase();
    error NotSeated();
    error NotAllowed();
    error AlreadyActed();
    error BadTeam();
    error TooEarly();
    error MessageTooLong();

    modifier inPhase(uint256 id, Phase phase) {
        if (_tables[id].phase != phase || id >= gameCount) revert WrongPhase();
        _;
    }

    // ------------------------------------------------------------------ lobby

    function createGame() external returns (uint256 id) {
        id = gameCount++;
        _tables[id].players[0] = msg.sender;
        _tables[id].joined = 1;
        emit GameCreated(id, msg.sender);
        emit Joined(id, 0, msg.sender);
    }

    function joinGame(uint256 id) external inPhase(id, Phase.Lobby) {
        Table storage t = _tables[id];
        if (t.joined == SEATS) revert NotAllowed();
        for (uint8 s; s < t.joined; ++s) {
            if (t.players[s] == msg.sender) revert NotAllowed();
        }
        emit Joined(id, t.joined, msg.sender);
        t.players[t.joined++] = msg.sender;
    }

    /// @notice Host starts the game. Empty seats are played by bots.
    function startGame(uint256 id) external inPhase(id, Phase.Lobby) {
        Table storage t = _tables[id];
        if (msg.sender != t.players[0]) revert NotAllowed();
        Secrets storage x = _secrets[id];

        // 4 is a power of two, so the bounded draw is uniform.
        x.traitor = FHE.randEuint8(SEATS);
        FHE.allowThis(x.traitor);
        for (uint8 s; s < SEATS; ++s) {
            x.isTraitor[s] = FHE.eq(x.traitor, s);
            FHE.allowThis(x.isTraitor[s]);
            if (t.players[s] != address(0)) FHE.allow(x.isTraitor[s], t.players[s]);
        }
        emit Started(id);
        _beginTeam(id);
    }

    // ------------------------------------------------------------------- jobs

    function leaderOf(uint256 id) public view returns (uint8) {
        return _tables[id].job % SEATS;
    }

    function proposeTeam(uint256 id, uint8 a, uint8 b) external inPhase(id, Phase.Team) {
        if (_seatOf(id, msg.sender) != leaderOf(id)) revert NotAllowed();
        if (a >= SEATS || b >= SEATS || a == b) revert BadTeam();
        _setTeam(id, uint8((1 << a) | (1 << b)));
    }

    /// @notice Secretly help (false) or sabotage (true). A crew member's sabotage does nothing.
    function play(uint256 id, externalEbool move, bytes calldata proof) external inPhase(id, Phase.Job) {
        Table storage t = _tables[id];
        uint8 seat = _seatOf(id, msg.sender);
        uint8 bit = uint8(1 << seat);
        if (t.teams[t.job] & bit == 0) revert NotAllowed();
        if (t.acted & bit != 0) revert AlreadyActed();

        _applyMove(id, seat, FHE.fromExternal(move, proof));
        t.acted |= bit;
        emit Acted(id, seat);
        if (t.acted == t.teams[t.job]) _closeJob(id);
    }

    /// @notice Anyone can post the KMS-signed job result.
    function resolveJob(uint256 id, bool sunk, bytes calldata proof) external inPhase(id, Phase.JobReveal) {
        Table storage t = _tables[id];
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_secrets[id].jobSunk);
        FHE.checkSignatures(handles, abi.encode(sunk), proof);

        emit JobResolved(id, t.job, sunk);
        if (sunk) {
            t.sunk |= uint8(1 << t.job);
            ++t.failedJobs;
            for (uint8 s; s < SEATS; ++s) {
                if (t.teams[t.job] & uint8(1 << s) != 0) ++t.suspicion[s];
            }
        }

        if (t.failedJobs == 2) {
            // Two sunk jobs: the traitor has won, no vote needed.
            _secrets[id].accused = FHE.asEuint8(NOBODY);
            _openFinalReveal(id);
        } else if (t.job == JOBS - 1) {
            _beginVote(id);
        } else {
            ++t.job;
            _beginTeam(id);
        }
    }

    // ----------------------------------------------------------------- voting

    /// @notice Cast an encrypted vote for a seat. Votes for yourself are ignored.
    function vote(uint256 id, externalEuint8 target, bytes calldata proof) external inPhase(id, Phase.Vote) {
        Table storage t = _tables[id];
        uint8 seat = _seatOf(id, msg.sender);
        uint8 bit = uint8(1 << seat);
        if (t.acted & bit != 0) revert AlreadyActed();

        euint8 choice = FHE.fromExternal(target, proof);
        Secrets storage x = _secrets[id];
        for (uint8 s; s < SEATS; ++s) {
            if (s == seat) continue;
            x.tally[s] = FHE.add(x.tally[s], FHE.asEuint8(FHE.eq(choice, s)));
            FHE.allowThis(x.tally[s]);
        }
        t.acted |= bit;
        emit Acted(id, seat);
        if (t.acted == 15) _closeVote(id);
    }

    /// @notice Anyone can post the KMS-signed traitor and accused seats.
    function resolveGame(
        uint256 id,
        uint8 traitor,
        uint8 accused,
        bytes calldata proof
    ) external inPhase(id, Phase.FinalReveal) {
        Table storage t = _tables[id];
        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(_secrets[id].traitor);
        handles[1] = FHE.toBytes32(_secrets[id].accused);
        FHE.checkSignatures(handles, abi.encode(traitor, accused), proof);

        t.traitor = traitor;
        t.accused = accused;
        t.crewWon = t.failedJobs < 2 && accused == traitor;
        t.phase = Phase.Done;
        emit GameOver(id, t.crewWon, traitor, accused);
    }

    // ------------------------------------------------------- stalls and chat

    /// @notice Keeps a table moving: a stalled leader gets an automatic team,
    ///         a missing job move counts as help, a missing vote is an abstention.
    function forceTimeout(uint256 id) external {
        Table storage t = _tables[id];
        _seatOf(id, msg.sender);
        if (block.timestamp <= t.deadline) revert TooEarly();
        if (t.phase == Phase.Team) _setTeam(id, _botTeam(id));
        else if (t.phase == Phase.Job) _closeJob(id);
        else if (t.phase == Phase.Vote) _closeVote(id);
        else revert WrongPhase();
    }

    function say(uint256 id, string calldata message) external {
        if (bytes(message).length > 140) revert MessageTooLong();
        emit Said(id, _seatOf(id, msg.sender), message);
    }

    // ------------------------------------------------------------------ views

    function getTable(uint256 id) external view returns (Table memory) {
        return _tables[id];
    }

    /// @notice Encrypted "is this seat the traitor". Only that seat's player can decrypt it.
    function getRole(uint256 id, uint8 seat) external view returns (ebool) {
        return _secrets[id].isTraitor[seat];
    }

    function getJobHandle(uint256 id) external view returns (ebool) {
        return _secrets[id].jobSunk;
    }

    function getFinalHandles(uint256 id) external view returns (euint8 traitor, euint8 accused) {
        return (_secrets[id].traitor, _secrets[id].accused);
    }

    // --------------------------------------------------------------- internal

    function _seatOf(uint256 id, address player) private view returns (uint8) {
        for (uint8 s; s < SEATS; ++s) {
            if (_tables[id].players[s] == player) return s;
        }
        revert NotSeated();
    }

    function _beginTeam(uint256 id) private {
        Table storage t = _tables[id];
        t.phase = Phase.Team;
        t.acted = 0;
        t.deadline = uint64(block.timestamp) + TURN_TIME;
        if (t.players[leaderOf(id)] == address(0)) _setTeam(id, _botTeam(id));
    }

    /// @dev Leader plus the least suspicious other seat. Uses public information only.
    function _botTeam(uint256 id) private view returns (uint8) {
        Table storage t = _tables[id];
        uint8 leader = leaderOf(id);
        uint8 best = (leader + 1) % SEATS;
        for (uint8 i = 2; i < SEATS; ++i) {
            uint8 s = (leader + i) % SEATS;
            if (t.suspicion[s] < t.suspicion[best]) best = s;
        }
        return uint8((1 << leader) | (1 << best));
    }

    function _setTeam(uint256 id, uint8 team) private {
        Table storage t = _tables[id];
        Secrets storage x = _secrets[id];
        t.teams[t.job] = team;
        t.phase = Phase.Job;
        t.acted = 0;
        t.deadline = uint64(block.timestamp) + TURN_TIME;
        x.jobSunk = FHE.asEbool(false);
        FHE.allowThis(x.jobSunk);
        emit TeamChosen(id, t.job, team);

        for (uint8 s; s < SEATS; ++s) {
            uint8 bit = uint8(1 << s);
            if (team & bit != 0 && t.players[s] == address(0)) {
                _applyMove(id, s, FHE.randEbool()); // a bot traitor sabotages half the time
                t.acted |= bit;
            }
        }
        if (t.acted == team) _closeJob(id);
    }

    function _applyMove(uint256 id, uint8 seat, ebool wantsSabotage) private {
        Secrets storage x = _secrets[id];
        x.jobSunk = FHE.or(x.jobSunk, FHE.and(wantsSabotage, x.isTraitor[seat]));
        FHE.allowThis(x.jobSunk);
    }

    function _closeJob(uint256 id) private {
        Table storage t = _tables[id];
        t.phase = Phase.JobReveal;
        ebool result = FHE.makePubliclyDecryptable(_secrets[id].jobSunk);
        emit JobClosed(id, t.job, result);
    }

    function _beginVote(uint256 id) private {
        Table storage t = _tables[id];
        Secrets storage x = _secrets[id];
        t.phase = Phase.Vote;
        t.acted = 0;
        t.deadline = uint64(block.timestamp) + TURN_TIME;

        // Bots vote from public information, so their votes are counted in the clear.
        uint8[4] memory botVotes;
        for (uint8 s; s < SEATS; ++s) {
            if (t.players[s] != address(0)) continue;
            uint8 pick = (s + 1) % SEATS;
            for (uint8 i = 2; i < SEATS; ++i) {
                uint8 other = (s + i) % SEATS;
                if (t.suspicion[other] > t.suspicion[pick]) pick = other;
            }
            ++botVotes[pick];
            t.acted |= uint8(1 << s);
        }
        for (uint8 s; s < SEATS; ++s) {
            x.tally[s] = FHE.asEuint8(botVotes[s]);
            FHE.allowThis(x.tally[s]);
        }
        emit VotingStarted(id);
    }

    /// @dev The accused is the seat with strictly the most votes, otherwise NOBODY.
    function _closeVote(uint256 id) private {
        Secrets storage x = _secrets[id];
        euint8 accused = FHE.asEuint8(NOBODY);
        for (uint8 s; s < SEATS; ++s) {
            ebool top = FHE.gt(x.tally[s], x.tally[(s + 1) % SEATS]);
            top = FHE.and(top, FHE.gt(x.tally[s], x.tally[(s + 2) % SEATS]));
            top = FHE.and(top, FHE.gt(x.tally[s], x.tally[(s + 3) % SEATS]));
            accused = FHE.select(top, FHE.asEuint8(s), accused);
        }
        x.accused = accused;
        _openFinalReveal(id);
    }

    function _openFinalReveal(uint256 id) private {
        Secrets storage x = _secrets[id];
        _tables[id].phase = Phase.FinalReveal;
        FHE.allowThis(x.accused);
        FHE.makePubliclyDecryptable(x.accused);
        FHE.makePubliclyDecryptable(x.traitor);
        emit FinalRevealReady(id, x.traitor, x.accused);
    }
}
