using Microsoft.AspNetCore.SignalR;
using WhitePad.Server.Auth;
using WhitePad.Server.Models;
using WhitePad.Server.Models.Messages;
using WhitePad.Server.Services;

namespace WhitePad.Server.Hubs;

public class WhiteboardHub : Hub<IWhiteboardClient>
{
    private readonly IRoomStateManager _roomStateManager;
    private readonly ILogger<WhiteboardHub> _logger;
    private readonly IConfiguration _configuration;
    // Hub instances live for a single invocation. Work that outlives the call
    // (the delayed grace-period removal) must send through the hub context.
    private readonly IHubContext<WhiteboardHub, IWhiteboardClient> _hubContext;
    private readonly StaffCodeGuard _staffCodeGuard;
    private readonly BoardPictureStore _pictures;
    private const int MaxQuestionLength = 280;
    // Longest typed answer kept (a few paragraphs; well inside SignalR's message limit).
    internal const int MaxTextLength = 2000;
    // Pens down can double as a timer ("you have 5 minutes"); up to 10 minutes.
    internal const int MaxFreezeCountdownSeconds = 600;
    private const string EraserStrokeMarker = "-eraser-";
    private const string EraserColorSentinel = "__WHITEPAD_ERASER__";
    // How long a dropped student keeps their place (and teacher tile) before
    // being removed. Long enough to ride out an iPad sleeping or a Wi-Fi blip;
    // clients that come back later rejoin automatically under the same name.
    // Configurable via Room:StudentDisconnectGraceSeconds (end-to-end tests shorten it).
    private const double DefaultStudentDisconnectGraceSeconds = 60;
    private readonly TimeSpan _studentDisconnectGracePeriod;

    public WhiteboardHub(
        IRoomStateManager roomStateManager,
        ILogger<WhiteboardHub> logger,
        IConfiguration configuration,
        IHubContext<WhiteboardHub, IWhiteboardClient> hubContext,
        StaffCodeGuard staffCodeGuard,
        BoardPictureStore? pictures = null,
        AuthSettings? auth = null,
        SignInSessions? sessions = null)
    {
        _staffCodeGuard = staffCodeGuard;
        Auth = auth ?? AuthSettings.From(configuration);
        _sessions = sessions;
        _pictures = pictures ?? new BoardPictureStore();
        _roomStateManager = roomStateManager;
        _logger = logger;
        _configuration = configuration;
        _hubContext = hubContext;
        _studentDisconnectGracePeriod = TimeSpan.FromSeconds(
            configuration.GetValue<double?>("Room:StudentDisconnectGraceSeconds") ?? DefaultStudentDisconnectGraceSeconds);
    }

    // School sign-in settings (Auth section). Off by default.
    private AuthSettings Auth { get; }
    private readonly SignInSessions? _sessions;

    // The board key must describe this socket, even if a different tab changes the cookie.
    public string GetBoardScope() => CurrentUser is { } user
        ? Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(user.Id)))
        : "anonymous";

    private async Task RetireConnectionAsync(string? previous, string group)
    {
        if (string.IsNullOrEmpty(previous) || previous == Context.ConnectionId) return;
        await Groups.RemoveFromGroupAsync(previous, group);
        _sessions?.Disconnect(previous);
    }

    // The signed-in account on this connection (the sign-in cookie comes with the
    // hub connection), or null when sign-in is off or nobody is signed in.
    private SignedInUser? CurrentUser => SignedInUser.From(Context.User, Auth);

    // Teacher creates a room. If the server has a staff code (Room:StaffCode),
    // use CreateRoomWithCode; this form is for servers without one (local
    // development, tests, the load test). With school sign-in on, either form
    // needs a signed-in teacher instead, and the staff code isn't used.
    public Task<CreateRoomResponse> CreateRoom(string roomName)
    {
        if (Auth.Enabled)
        {
            return CreateRoomForSignedInTeacherAsync(roomName);
        }
        if (StaffCodeRequired)
        {
            throw new HubException("A staff code is needed to create a room.");
        }
        return CreateRoomCoreAsync(roomName);
    }

    public Task<CreateRoomResponse> CreateRoomWithCode(string roomName, string? staffCode)
    {
        if (Auth.Enabled)
        {
            return CreateRoomForSignedInTeacherAsync(roomName);
        }
        var address = Context.GetHttpContext()?.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        switch (_staffCodeGuard.Check(_configuration["Room:StaffCode"], staffCode, address))
        {
            case StaffCodeGuard.Result.TooManyAttempts:
                _logger.LogWarning("Room creation refused: too many wrong staff codes from {Address}", address);
                throw new HubException("Too many wrong staff codes. Wait a few minutes and try again.");
            case StaffCodeGuard.Result.WrongCode:
                _logger.LogWarning("Room creation refused: wrong staff code from {Address}", address);
                throw new HubException("That staff code isn't right.");
        }
        return CreateRoomCoreAsync(roomName);
    }

    private bool StaffCodeRequired => !string.IsNullOrEmpty(_configuration["Room:StaffCode"]);

    private Task<CreateRoomResponse> CreateRoomForSignedInTeacherAsync(string roomName)
    {
        var user = CurrentUser;
        if (user == null)
        {
            throw new HubException("Sign in with your school account to create a room.");
        }
        if (!user.IsTeacher)
        {
            _logger.LogWarning("Room creation refused: signed-in account without the teacher role");
            throw new HubException("Only staff can create rooms.");
        }
        return CreateRoomCoreAsync(roomName, user.Id);
    }

    private async Task<CreateRoomResponse> CreateRoomCoreAsync(string roomName, string? ownerId = null)
    {
        if (string.IsNullOrWhiteSpace(roomName) || roomName.Length > 100 || roomName.Any(char.IsControl))
            throw new HubException("Use a room name of up to 100 characters.");
        var room = await _roomStateManager.CreateRoomAsync();
        room.RoomName = roomName;
        room.OwnerId = ownerId;

        _logger.LogInformation("Room created: {RoomId}", room.RoomId);

        var joinUrl = BuildJoinUrl(room.RoomId, room.JoinToken);
        _logger.LogInformation("Join URL generated for room {RoomId}", room.RoomId);

        return new CreateRoomResponse
        {
            RoomId = room.RoomId,
            RoomName = roomName,
            JoinToken = room.JoinToken,
            TeacherToken = room.TeacherToken,
            JoinUrl = joinUrl,
            CreatedAt = room.CreatedAt
        };
    }

    // Teacher makes a new join code: the old QR code and link stop working (say a
    // photo of the QR code was shared outside the lesson). Students already in
    // the room are unaffected: they resume with their own session tokens.
    public async Task<NewJoinCodeResponse> NewJoinCode(string roomId)
    {
        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null)
        {
            return new NewJoinCodeResponse { Success = false, Error = "Not the teacher of this room" };
        }

        var token = await _roomStateManager.RotateJoinTokenAsync(roomId);
        if (token == null)
        {
            return new NewJoinCodeResponse { Success = false, Error = "Room not found" };
        }

        _logger.LogInformation("New join code for room {RoomId}", roomId);
        return new NewJoinCodeResponse
        {
            Success = true,
            JoinToken = token,
            JoinUrl = BuildJoinUrl(roomId, token)
        };
    }

    private string BuildJoinUrl(string roomId, string joinToken)
    {
        var publicHostname = _configuration["PublicHostname"];
        var host = !string.IsNullOrEmpty(publicHostname)
            ? publicHostname
            : $"{NetworkUtility.GetLocalIPAddress()}:5001";
        return $"https://{host}/join?roomId={roomId}&token={joinToken}";
    }

    // Teacher joins room to view dashboard.
    // Requires the TeacherToken returned from CreateRoom — the student-facing
    // JoinToken is not sufficient, otherwise any student could claim the teacher
    // role and receive every participant's stroke broadcasts.
    public async Task JoinRoomAsTeacher(string roomId, string? teacherToken = null)
    {
        var room = await _roomStateManager.GetRoomAsync(roomId);
        if (room == null)
        {
            _logger.LogWarning("Teacher tried to join non-existent room: {RoomId}", roomId);
            throw new HubException("Room not found");
        }

        if (string.IsNullOrEmpty(teacherToken) ||
            !await _roomStateManager.ValidateTeacherTokenAsync(roomId, teacherToken))
        {
            _logger.LogWarning(
                "Rejected JoinRoomAsTeacher for room {RoomId} from {ConnectionId}: invalid or missing teacher token",
                roomId, Context.ConnectionId);
            throw new HubException("Invalid teacher token");
        }

        // A room made by a signed-in teacher also needs that teacher's account,
        // so a copied teacher link alone isn't enough.
        if (!SignedInUser.CanTeach(room.OwnerId, CurrentUser, Auth))
        {
            var user = CurrentUser;
            if (user == null)
            {
                throw new HubException("Sign in with your school account to open this room.");
            }
            if (!user.IsTeacher) throw new HubException("Only staff can open a teacher dashboard.");
            if (user.Id != room.OwnerId)
            {
                _logger.LogWarning("Rejected JoinRoomAsTeacher for room {RoomId}: not the account that created it", roomId);
                throw new HubException("This room was started by another account. Sign in as the teacher who started it.");
            }
        }

        await room.MembershipGate.WaitAsync(Context.ConnectionAborted);
        try
        {
            var previous = room.TeacherSessionId;
            await _roomStateManager.UpdateTeacherSessionAsync(roomId, Context.ConnectionId);
            await RetireConnectionAsync(previous, TeacherGroup(roomId));
            await Groups.AddToGroupAsync(Context.ConnectionId, TeacherGroup(roomId));
        }
        finally { room.MembershipGate.Release(); }

        _logger.LogInformation("Teacher joined room: {RoomId}", roomId);

        // Send current participants to teacher. Lock state is left as it is:
        // this also runs when a teacher dashboard reconnects or refreshes, and
        // must not silently unlock students who are still shown as locked.
        foreach (var student in room.SnapshotParticipants())
        {
            await Clients.Caller.ParticipantJoined(ToParticipantJoined(student));
        }

        await Clients.Caller.QuestionChanged(new QuestionChanged
        {
            Question = room.CurrentQuestion,
            PictureId = room.PictureId
        });

        await Clients.Caller.SpotlightChanged(ToSpotlightChanged(room, forTeacher: true));
        await Clients.Caller.RoomFrozen(new RoomFrozen
        {
            IsFrozen = room.Settings.IsFrozen,
            CountdownSeconds = room.Settings.FreezeCountdownSecondsLeft(DateTime.UtcNow)
        });

        // The server keeps no board state, so a fresh or reconnected teacher
        // dashboard has nothing to show. Ask every student to replay their board.
        await Clients.Group(StudentsGroup(roomId)).ResyncRequested();
    }

    // Student joins room
    public async Task<JoinRoomResponse> JoinRoomAsStudent(string roomId, string joinToken, string? displayName = null)
    {
        _logger.LogInformation("Student attempting to join room: {RoomId}", roomId);

        // Validate room and token
        var room = await _roomStateManager.GetRoomAsync(roomId);
        if (room == null)
        {
            return new JoinRoomResponse { Success = false, Error = "Room not found" };
        }

        var isValidToken = await _roomStateManager.ValidateJoinTokenAsync(roomId, joinToken);
        if (!isValidToken)
        {
            return new JoinRoomResponse { Success = false, Error = "This join code no longer works. Ask your teacher for the current QR code or link." };
        }

        // With school sign-in on, a signed-in student's board shows their account
        // name (whatever was typed); signed-out students join with a typed name
        // unless the server requires signing in.
        var auth = Auth;
        if (auth.Enabled)
        {
            var user = CurrentUser;
            if (user != null)
            {
                displayName = user.Name;
            }
            else if (!auth.AllowAnonymousStudents)
            {
                return new JoinRoomResponse { Success = false, SignInRequired = true, Error = "Sign in with your school account to join." };
            }
        }

        if (displayName is { Length: > 100 } || displayName?.Any(char.IsControl) == true)
            return new JoinRoomResponse { Success = false, Error = "Invalid display name." };

        // Serialise membership and group changes with ResumeStudentSession and KickStudent.
        Student student;
        bool replacedExistingSeat;
        await room.MembershipGate.WaitAsync(Context.ConnectionAborted);
        try
        {
            var accountId = CurrentUser?.Id;
            var existingForAccount = !string.IsNullOrEmpty(accountId)
                ? room.FindParticipant(s => s.AccountId == accountId)
                : null;
            var previousConnectionId = existingForAccount?.ConnectionId;
            replacedExistingSeat = existingForAccount != null;
            try
            {
                student = await _roomStateManager.AddStudentAsync(roomId, Context.ConnectionId, displayName, accountId);
            }
            catch (InvalidOperationException ex)
            {
                return new JoinRoomResponse { Success = false, Error = ex.Message };
            }

            // A student joining while the class is locked ("Lock all") starts locked,
            // including one rejoining after their disconnect grace period ran out.
            student.IsLocked = room.Settings.IsLocked || student.IsLocked;

            // Retire the replaced device's connection; when it reconnects and tries
            // ResumeStudentSession with its old token, it receives Replaced = true
            // and stops cleanly without wiping shared browser storage or fighting back.
            await RetireConnectionAsync(previousConnectionId, room.StudentsGroupName);
            await Groups.AddToGroupAsync(Context.ConnectionId, room.StudentsGroupName);
        }
        finally { room.MembershipGate.Release(); }

        _logger.LogInformation("Student joined: {StudentId} in room {RoomId}", student.StudentId, roomId);

        // Notify teacher (and clear stale ink from the replaced device's tile on account takeover).
        if (replacedExistingSeat)
        {
            await Clients.Group(room.TeacherGroupName).BoardCleared(new BoardCleared { StudentId = student.StudentId });
        }
        await Clients.Group(room.TeacherGroupName).ParticipantJoined(ToParticipantJoined(student));

        return new JoinRoomResponse
        {
            Success = true,
            StudentId = student.StudentId,
            StudentSessionToken = student.StudentSessionToken,
            DisplayName = student.DisplayName,
            RoomSettings = room.Settings,
            IsLocked = student.IsLocked,
            CurrentQuestion = room.CurrentQuestion,
            CurrentPictureId = room.PictureId,
            FreezeCountdownSeconds = room.Settings.FreezeCountdownSecondsLeft(DateTime.UtcNow),
            Spotlight = room.SpotlightStudentId == null ? null : ToSpotlightChanged(room, forTeacher: false),
            JoinToken = room.JoinToken
        };
    }

    // Student reconnects after a browser refresh using the private session token
    // returned by JoinRoomAsStudent. This keeps the teacher tile stable.
    public async Task<JoinRoomResponse> ResumeStudentSession(string roomId, string joinToken, string studentSessionToken)
    {
        _logger.LogInformation("Student attempting to resume room: {RoomId}", roomId);

        var room = await _roomStateManager.GetRoomAsync(roomId);
        if (room == null)
        {
            return new JoinRoomResponse { Success = false, Error = "Room not found" };
        }

        // Rotating the join code must not interrupt existing pupils.
        _ = joinToken;
        var user = CurrentUser;
        if (Auth.Enabled && !Auth.AllowAnonymousStudents && user == null)
            return new JoinRoomResponse { SignInRequired = true, Error = "Sign in to resume." };

        Student? student;
        await room.MembershipGate.WaitAsync(Context.ConnectionAborted);
        try
        {
            var previous = room.FindParticipant(s => s.StudentSessionToken == studentSessionToken)?.ConnectionId;
            student = await _roomStateManager.ResumeStudentAsync(roomId, studentSessionToken, Context.ConnectionId, user?.Id);
            if (student == null)
            {
                if (user != null && room.FindParticipant(s => s.AccountId == user.Id && s.IsConnected) != null)
                {
                    return new JoinRoomResponse
                    {
                        Success = false,
                        Replaced = true,
                        Error = "You joined this room on another device."
                    };
                }
                return new JoinRoomResponse { Error = "Student session expired" };
            }
            await RetireConnectionAsync(previous, StudentsGroup(roomId));
            await Groups.AddToGroupAsync(Context.ConnectionId, StudentsGroup(roomId));
        }
        finally { room.MembershipGate.Release(); }

        _logger.LogInformation("Student resumed: {StudentId} in room {RoomId}", student.StudentId, roomId);

        await Clients.Group(TeacherGroup(roomId)).ParticipantJoined(ToParticipantJoined(student));

        return new JoinRoomResponse
        {
            Success = true,
            StudentId = student.StudentId,
            StudentSessionToken = student.StudentSessionToken,
            DisplayName = student.DisplayName,
            RoomSettings = room.Settings,
            IsLocked = student.IsLocked,
            CurrentQuestion = room.CurrentQuestion,
            CurrentPictureId = room.PictureId,
            FreezeCountdownSeconds = room.Settings.FreezeCountdownSecondsLeft(DateTime.UtcNow),
            Spotlight = room.SpotlightStudentId == null ? null : ToSpotlightChanged(room, forTeacher: false),
            JoinToken = room.JoinToken
        };
    }

    // Student sends stroke batch
    public async Task SendStrokeBatch(StrokeBatch batch)
    {
        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (student == null)
        {
            _logger.LogWarning("Unknown student tried to send stroke: {ConnectionId}", Context.ConnectionId);
            return;
        }

        if (!BoardInput.Valid(batch)) throw new HubException("Invalid stroke.");
        // Set student ID on batch (security - don't trust client)
        batch.StudentId = student.StudentId;
        batch.IsEraser = batch.IsEraser ||
            batch.StrokeId.Contains(EraserStrokeMarker, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(batch.Color, EraserColorSentinel, StringComparison.Ordinal) ||
            batch.LineWidth < 0;

        if (room == null)
        {
            _logger.LogWarning("Student {StudentId} not in any room", student.StudentId);
            return;
        }

        // Keep the room alive against the expiration sweep while drawing without
        // triggering a 2-second persistence fsync on every stroke batch.
        room.TouchActivity(DateTime.UtcNow);

        // Send to the teacher (and the class, while this board is spotlighted)
        await Clients.Group(room.TeacherGroupName).ReceiveStrokeBatch(batch);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.ReceiveStrokeBatch(batch);
    }

    // Student sends shape
    public async Task SendShape(Shape shape)
    {
        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (student == null)
        {
            _logger.LogWarning("Unknown student tried to send shape: {ConnectionId}", Context.ConnectionId);
            return;
        }

        if (!BoardInput.Valid(shape)) throw new HubException("Invalid shape.");
        // Set student ID on shape (security - don't trust client)
        shape.StudentId = student.StudentId;

        if (room == null)
        {
            _logger.LogWarning("Student {StudentId} not in any room", student.StudentId);
            return;
        }

        room.TouchActivity(DateTime.UtcNow);

        var shapeDrawn = ToShapeDrawn(shape);

        // Send to the teacher (and the class, while this board is spotlighted)
        await Clients.Group(room.TeacherGroupName).ReceiveShape(shapeDrawn);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.ReceiveShape(shapeDrawn);
    }

    // Student switches between drawing and typing their answer.
    public async Task SetInputMode(string inputMode)
    {
        if (inputMode is not ("draw" or "type"))
        {
            _logger.LogWarning("Invalid input mode: {InputMode}", inputMode);
            return;
        }

        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (room == null || student == null) return;

        student.InputMode = inputMode;
        var message = new StudentInputModeChanged
        {
            StudentId = student.StudentId,
            InputMode = inputMode
        };
        await Clients.Group(TeacherGroup(room.RoomId)).StudentInputModeChanged(message);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.StudentInputModeChanged(message);
    }

    // Board shapes outside this range are refused (a device would have to be
    // four times as wide as it is tall, or the other way round).
    public const double MinBoardAspect = 0.25;
    public const double MaxBoardAspect = 4.0;

    // The shape of the student's drawing area (width / height), so the teacher
    // sees the board as the student does. Sent on joining and when it changes.
    public async Task SetBoardAspect(double aspect)
    {
        if (!double.IsFinite(aspect) || aspect < MinBoardAspect || aspect > MaxBoardAspect)
        {
            _logger.LogWarning("Invalid board aspect: {Aspect}", aspect);
            return;
        }

        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (room == null || student == null) return;

        aspect = Math.Round(aspect, 3);
        if (student.BoardAspect == aspect) return;
        student.BoardAspect = aspect;

        var message = new BoardAspectChanged { StudentId = student.StudentId, Aspect = aspect };
        await Clients.Group(TeacherGroup(room.RoomId)).BoardAspectChanged(message);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.BoardAspectChanged(message);
    }

    // Student's typed answer (the whole text). Not kept on the server: like the
    // drawing, it lives on the student's device and is resent on a resync.
    public async Task SendText(string? text)
    {
        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (room == null || student == null) return;

        text ??= string.Empty;
        if (text.Length > MaxTextLength)
            text = text[..MaxTextLength];

        room.TouchActivity(DateTime.UtcNow);
        var update = new TextUpdate
        {
            StudentId = student.StudentId,
            Text = text
        };
        await Clients.Group(room.TeacherGroupName).ReceiveText(update);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.ReceiveText(update);
    }

    // Student sets confidence level
    public async Task SetConfidence(string confidenceLevel)
    {
        var connectionId = Context.ConnectionId;

        // Validate confidence level
        var validLevels = new[] { "none", "red", "amber", "green" };
        if (!validLevels.Contains(confidenceLevel))
        {
            _logger.LogWarning("Invalid confidence level: {ConfidenceLevel}", confidenceLevel);
            return;
        }

        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(connectionId);
        if (room == null)
        {
            _logger.LogWarning("Student not in any room, cannot set confidence");
            return;
        }

        if (student == null) return;

        // Update confidence level
        student.ConfidenceLevel = confidenceLevel;
        student.LastSeenAt = DateTime.UtcNow;

        _logger.LogInformation("Student {StudentId} set confidence to {Level}", student.StudentId, confidenceLevel);

        // Notify teacher
        var message = new ConfidenceChanged
        {
            StudentId = student.StudentId,
            ConfidenceLevel = confidenceLevel
        };

        await Clients.Group(TeacherGroup(room.RoomId)).ConfidenceChanged(message);
    }

    // Student undoes a stroke
    public async Task UndoStroke(string strokeId)
    {
        var connectionId = Context.ConnectionId;

        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(connectionId);
        if (room == null)
        {
            _logger.LogWarning("Student not in any room, cannot undo stroke");
            return;
        }

        if (student == null) return;

        if (!BoardInput.ValidId(strokeId)) throw new HubException("Invalid stroke ID.");

        // Notify teacher
        var message = new StrokeUndone
        {
            StudentId = student.StudentId,
            StrokeId = strokeId
        };

        await Clients.Group(TeacherGroup(room.RoomId)).StrokeUndone(message);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.StrokeUndone(message);
    }

    // Student clears their board
    public async Task ClearBoard()
    {
        var connectionId = Context.ConnectionId;

        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(connectionId);
        if (room == null)
        {
            _logger.LogWarning("Student not in any room, cannot clear board");
            return;
        }

        if (student == null) return;

        _logger.LogInformation("Student {StudentId} cleared their board", student.StudentId);

        // Notify teacher
        var message = new BoardCleared
        {
            StudentId = student.StudentId
        };

        await Clients.Group(TeacherGroup(room.RoomId)).BoardCleared(message);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.BoardCleared(message);
    }

    // Teacher locks individual student
    public async Task LockStudent(string roomId, string studentId)
    {
        _logger.LogInformation("Teacher locking student {StudentId} in room {RoomId}", studentId, roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        var student = room.FindParticipant(s => s.StudentId == studentId);
        if (student == null)
        {
            _logger.LogWarning("Student not found: {StudentId}", studentId);
            return;
        }

        await SetStudentLockStateAndNotifyAsync(roomId, student, isLocked: true);
    }

    // Teacher unlocks individual student
    public async Task UnlockStudent(string roomId, string studentId)
    {
        _logger.LogInformation("Teacher unlocking student {StudentId} in room {RoomId}", studentId, roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        var student = room.FindParticipant(s => s.StudentId == studentId);
        if (student == null)
        {
            _logger.LogWarning("Student not found: {StudentId}", studentId);
            return;
        }

        await SetStudentLockStateAndNotifyAsync(roomId, student, isLocked: false);
    }

    // Teacher locks all students
    public async Task LockAllStudents(string roomId)
    {
        _logger.LogInformation("Teacher locking all students in room {RoomId}", roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        // Remembered so students who join later are locked too.
        room.Settings.IsLocked = true;

        foreach (var student in room.SnapshotParticipants())
        {
            await SetStudentLockStateAndNotifyAsync(roomId, student, isLocked: true);
        }
    }

    // Teacher unlocks all students
    public async Task UnlockAllStudents(string roomId)
    {
        _logger.LogInformation("Teacher unlocking all students in room {RoomId}", roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        room.Settings.IsLocked = false;

        foreach (var student in room.SnapshotParticipants())
        {
            await SetStudentLockStateAndNotifyAsync(roomId, student, isLocked: false);
        }
    }

    // Teacher freezes the room ("Pens down") or unfreezes it. Remembered for
    // students who join or reconnect while it is on.
    // countdownSeconds (0 to MaxFreezeCountdownSeconds) gives students that
    // long to finish, with a countdown on their screens, before pens go down.
    public async Task SetFreeze(string roomId, bool isFrozen, int countdownSeconds)
    {
        _logger.LogInformation("Teacher {Action} room {RoomId}", isFrozen ? "freezing" : "unfreezing", roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        var countdown = isFrozen ? Math.Clamp(countdownSeconds, 0, MaxFreezeCountdownSeconds) : 0;
        room.Settings.IsFrozen = isFrozen;
        room.Settings.FreezeCountdownEndsAt = countdown > 0 ? DateTime.UtcNow.AddSeconds(countdown) : null;
        var message = new RoomFrozen { IsFrozen = isFrozen, CountdownSeconds = countdown };
        await Clients.Group(TeacherGroup(roomId)).RoomFrozen(message);
        await Clients.Group(StudentsGroup(roomId)).RoomFrozen(message);
    }

    // Teacher kicks a student (disconnects them, sends them back to name input)
    public async Task KickStudent(string roomId, string studentId)
    {
        _logger.LogInformation("Teacher kicking student {StudentId} from room {RoomId}", studentId, roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        string? connectionId;
        await room.MembershipGate.WaitAsync(Context.ConnectionAborted);
        try
        {
            var student = room.FindParticipant(s => s.StudentId == studentId);
            if (student == null)
            {
                _logger.LogWarning("Student not found: {StudentId}", studentId);
                return;
            }

            connectionId = student.ConnectionId;

            // Remove student from room
            await _roomStateManager.RemoveStudentAsync(roomId, studentId);
            if (!string.IsNullOrEmpty(connectionId))
            {
                await Groups.RemoveFromGroupAsync(connectionId, room.StudentsGroupName);
            }
        }
        finally { room.MembershipGate.Release(); }
        _logger.LogInformation("Removed student {StudentId} from room {RoomId}", studentId, roomId);

        // Notify teacher that student left
        var participantLeft = new ParticipantLeft
        {
            StudentId = studentId
        };
        await Clients.Group(TeacherGroup(roomId)).ParticipantLeft(participantLeft);
        _logger.LogInformation("Sent ParticipantLeft notification for student {StudentId} to group {TeacherGroup}", studentId, TeacherGroup(roomId));

        // Notify the student they've been kicked (sends them back to name input)
        if (!string.IsNullOrEmpty(connectionId))
        {
            await Clients.Client(connectionId).Kicked();
        }

        await EndSpotlightIfShowingAsync(Clients, room, studentId);
    }

    // Teacher shows one student's board on every student's screen (studentId
    // null ends it). The board isn't kept here: the student is asked to replay
    // it, and while it is shown their board messages go to the class as well.
    public async Task SetSpotlight(string roomId, string? studentId, bool showName)
    {
        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        Student? student = null;
        if (!string.IsNullOrEmpty(studentId))
        {
            student = room.FindParticipant(s => s.StudentId == studentId);
            if (student == null)
            {
                _logger.LogWarning("Spotlight: student not found: {StudentId}", studentId);
                return;
            }
        }

        _logger.LogInformation("Teacher {Action} spotlight in room {RoomId}", student == null ? "ended" : "set", roomId);
        room.SpotlightStudentId = student?.StudentId;
        room.SpotlightShowName = student != null && showName;
        await SendSpotlightAsync(Clients, room);

        if (student != null && student.IsConnected && !string.IsNullOrEmpty(student.ConnectionId))
        {
            await Clients.Client(student.ConnectionId).ResyncRequested();
        }
    }

    // A student who has just joined or come back asks for the spotlighted
    // board: its student replays it (to the teacher and the class).
    public async Task RequestSpotlightBoard()
    {
        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (room == null || student == null || room.SpotlightStudentId == null) return;
        if (room.SpotlightStudentId == student.StudentId) return;

        var shown = room.FindParticipant(s => s.StudentId == room.SpotlightStudentId);
        if (shown != null && shown.IsConnected && !string.IsNullOrEmpty(shown.ConnectionId))
        {
            await Clients.Client(shown.ConnectionId).ResyncRequested();
        }
    }

    // Teacher clears a specific student's board
    public async Task ClearStudentBoard(string roomId, string studentId)
    {
        _logger.LogInformation("Teacher clearing board for student {StudentId} in room {RoomId}", studentId, roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        var student = room.FindParticipant(s => s.StudentId == studentId);
        if (student == null)
        {
            _logger.LogWarning("Student not found: {StudentId}", studentId);
            return;
        }

        var boardCleared = new BoardCleared
        {
            StudentId = studentId
        };

        // Notify the student to clear their board
        if (!string.IsNullOrEmpty(student.ConnectionId))
        {
            await Clients.Client(student.ConnectionId).BoardCleared(boardCleared);
        }

        // Notify teacher to clear this student's tile
        await Clients.Group(TeacherGroup(roomId)).BoardCleared(boardCleared);
        if (SpotlightViewers(room, student) is { } viewers) await viewers.BoardCleared(boardCleared);
        _logger.LogInformation("Sent BoardCleared notification for student {StudentId}", studentId);
    }

    // Teacher clears all student boards in the room
    public async Task ClearAllBoards(string roomId)
    {
        _logger.LogInformation("Teacher clearing all boards in room {RoomId}", roomId);

        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        await ClearAllBoardsAsync(room);
    }

    private async Task ClearAllBoardsAsync(Room room)
    {
        var roomId = room.RoomId;
        foreach (var student in room.SnapshotParticipants())
        {
            var boardCleared = new BoardCleared
            {
                StudentId = student.StudentId
            };

            // Notify the student to clear their board
            if (!string.IsNullOrEmpty(student.ConnectionId))
            {
                await Clients.Client(student.ConnectionId).BoardCleared(boardCleared);
            }

            // Notify teacher to clear this student's tile
            await Clients.Group(TeacherGroup(roomId)).BoardCleared(boardCleared);
            if (SpotlightViewers(room, student) is { } viewers) await viewers.BoardCleared(boardCleared);
        }

        _logger.LogInformation("Sent BoardCleared notifications for all students in room {RoomId}", roomId);
    }

    // Teacher sets a question for the room
    public async Task SetQuestion(string? roomIdOrQuestion = null, string? question = null)
    {
        var room = await _roomStateManager.GetRoomAsync(roomIdOrQuestion ?? string.Empty);
        string? normalizedQuestionInput;
        string roomId;

        if (room != null)
        {
            // New signature: SetQuestion(roomId, question)
            roomId = room.RoomId;
            normalizedQuestionInput = question;
        }
        else
        {
            // Legacy signature: SetQuestion(question)
            room = await GetRoomByTeacherConnectionIdAsync(Context.ConnectionId);
            if (room == null)
            {
                _logger.LogWarning("No room found for teacher connection {ConnectionId} when setting question", Context.ConnectionId);
                return;
            }

            roomId = room.RoomId;
            normalizedQuestionInput = roomIdOrQuestion;
        }

        _logger.LogInformation("Teacher setting question in room {RoomId}", roomId);

        if (room == null)
        {
            _logger.LogWarning("Room not found: {RoomId}", roomId);
            return;
        }

        if (!IsAuthorizedTeacher(room))
        {
            _logger.LogWarning(
                "Rejected SetQuestion in room {RoomId} from {ConnectionId}: not the active teacher session",
                roomId, Context.ConnectionId);
            return;
        }

        var normalized = string.IsNullOrWhiteSpace(normalizedQuestionInput)
            ? null
            : normalizedQuestionInput.Trim();

        if (!string.IsNullOrEmpty(normalized) && normalized.Length > MaxQuestionLength)
        {
            normalized = normalized[..MaxQuestionLength];
        }

        room.CurrentQuestion = normalized;

        foreach (var student in room.SnapshotParticipants())
        {
            student.HasAnswered = false;
        }

        var message = new QuestionChanged
        {
            Question = room.CurrentQuestion,
            PictureId = room.PictureId
        };

        await Clients.Group(TeacherGroup(roomId)).QuestionChanged(message);
        await Clients.Group(StudentsGroup(roomId)).QuestionChanged(message);

        foreach (var student in room.SnapshotParticipants())
        {
            await Clients.Group(TeacherGroup(roomId)).AnsweredChanged(new AnsweredChanged
            {
                StudentId = student.StudentId,
                HasAnswered = false
            });
        }
    }

    // Teacher sends the question and picture students see on their boards
    // (either may be null; pictureId comes from POST /api/rooms/{roomId}/pictures).
    // startFresh is "Next question": every board is cleared, answered and
    // confidence are reset, and Show to class and Pens down end, so the class
    // starts the new question together.
    public async Task UpdateQuestion(string roomId, string? question, string? pictureId, bool startFresh)
    {
        var room = await GetAuthorizedTeacherRoomAsync(roomId);
        if (room == null) return;

        if (!string.IsNullOrEmpty(pictureId) && !_pictures.BelongsTo(pictureId, roomId))
        {
            throw new HubException("That picture isn't available any more. Choose it again.");
        }

        var normalized = string.IsNullOrWhiteSpace(question) ? null : question.Trim();
        if (normalized is { Length: > MaxQuestionLength }) normalized = normalized[..MaxQuestionLength];
        var newPictureId = string.IsNullOrEmpty(pictureId) ? null : pictureId;

        _logger.LogInformation("Teacher {Action} question in room {RoomId}", startFresh ? "starting the next" : "updating the", roomId);

        if (startFresh)
        {
            await ClearAllBoardsAsync(room);

            foreach (var student in room.SnapshotParticipants())
            {
                student.ConfidenceLevel = "none";
                var confidence = new ConfidenceChanged { StudentId = student.StudentId, ConfidenceLevel = "none" };
                await Clients.Group(TeacherGroup(roomId)).ConfidenceChanged(confidence);
                if (!string.IsNullOrEmpty(student.ConnectionId))
                {
                    await Clients.Client(student.ConnectionId).ConfidenceChanged(confidence);
                }
            }

            if (room.SpotlightStudentId != null)
            {
                room.SpotlightStudentId = null;
                room.SpotlightShowName = false;
                await SendSpotlightAsync(Clients, room);
            }

            if (room.Settings.IsFrozen)
            {
                room.Settings.IsFrozen = false;
                room.Settings.FreezeCountdownEndsAt = null;
                var unfrozen = new RoomFrozen { IsFrozen = false };
                await Clients.Group(TeacherGroup(roomId)).RoomFrozen(unfrozen);
                await Clients.Group(StudentsGroup(roomId)).RoomFrozen(unfrozen);
            }
        }

        // Sending the same question and picture again (without Start fresh)
        // keeps students' "answered"; anything new resets it.
        var resetAnswered = startFresh || normalized != room.CurrentQuestion || newPictureId != room.PictureId;
        room.CurrentQuestion = normalized;
        room.PictureId = newPictureId;
        room.LastActivityAt = DateTime.UtcNow;
        _pictures.RemoveRoomPicturesExcept(roomId, newPictureId);

        var message = new QuestionChanged { Question = normalized, PictureId = newPictureId, StartFresh = startFresh };
        await Clients.Group(TeacherGroup(roomId)).QuestionChanged(message);
        await Clients.Group(StudentsGroup(roomId)).QuestionChanged(message);

        if (!resetAnswered) return;
        foreach (var student in room.SnapshotParticipants())
        {
            student.HasAnswered = false;
            await Clients.Group(TeacherGroup(roomId)).AnsweredChanged(new AnsweredChanged
            {
                StudentId = student.StudentId,
                HasAnswered = false
            });
        }
    }

    private async ValueTask<Room?> GetRoomByTeacherConnectionIdAsync(string connectionId)
    {
        var rooms = await _roomStateManager.GetAllRoomsAsync();
        return rooms.FirstOrDefault(room => room.TeacherSessionId == connectionId);
    }

    // Used by the /check page to time a round trip over the live connection.
    // Needs no room; rate limited like any other call.
    public long Ping() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    // Student sets answered state
    public async Task SetAnswered(bool hasAnswered)
    {
        var (room, student) = await GetRoomAndStudentByConnectionIdAsync(Context.ConnectionId);
        if (room == null || student == null)
        {
            _logger.LogWarning("Student not in any room, cannot set answered");
            return;
        }

        student.HasAnswered = hasAnswered;

        await Clients.Group(TeacherGroup(room.RoomId)).AnsweredChanged(new AnsweredChanged
        {
            StudentId = student.StudentId,
            HasAnswered = hasAnswered
        });
    }

    // Handle disconnect
    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        _logger.LogInformation("Connection disconnected: {ConnectionId}", Context.ConnectionId);

        var (room, student) = await _roomStateManager.MarkStudentDisconnectedAsync(Context.ConnectionId);
        if (room == null || student == null)
        {
            _logger.LogInformation("No student found for connection {ConnectionId}, might be teacher", Context.ConnectionId);
            await base.OnDisconnectedAsync(exception);
            return;
        }

        _logger.LogInformation("Found student {StudentId} for disconnection", student.StudentId);

        // Keep the teacher's copy of the board: the student usually comes back
        // within seconds and replays it anyway. Just mark the tile as offline.
        await Clients.Group(TeacherGroup(room.RoomId)).ParticipantConnectionChanged(new ParticipantConnectionChanged
        {
            StudentId = student.StudentId,
            IsConnected = false
        });

        _ = RemoveDisconnectedStudentAfterGraceAsync(room.RoomId, student.StudentId, Context.ConnectionId);

        await base.OnDisconnectedAsync(exception);
    }

    private async Task RemoveDisconnectedStudentAfterGraceAsync(string roomId, string studentId, string disconnectedConnectionId)
    {
        try
        {
            await Task.Delay(_studentDisconnectGracePeriod);

            var removed = await _roomStateManager.RemoveStudentIfStillDisconnectedAsync(roomId, studentId, disconnectedConnectionId);
            if (!removed) return;

            var leftMessage = new ParticipantLeft
            {
                StudentId = studentId,
                Reason = "disconnect",
                LeftAt = DateTime.UtcNow
            };

            await _hubContext.Clients.Group(TeacherGroup(roomId)).ParticipantLeft(leftMessage);
            if (await _roomStateManager.GetRoomAsync(roomId) is { } room)
            {
                await EndSpotlightIfShowingAsync(_hubContext.Clients, room, studentId);
            }

            _logger.LogInformation("Removed disconnected student {StudentId} from room {RoomId} after grace period", studentId, roomId);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to remove disconnected student {StudentId} from room {RoomId}", studentId, roomId);
        }
    }

    private async Task<(Room? Room, Student? Student)> GetRoomAndStudentByConnectionIdAsync(string connectionId) =>
        await _roomStateManager.FindStudentByConnectionIdAsync(connectionId);

    private async Task SetStudentLockStateAndNotifyAsync(string roomId, Student student, bool isLocked)
    {
        student.IsLocked = isLocked;

        var message = new StudentLocked
        {
            StudentId = student.StudentId,
            IsLocked = isLocked
        };

        await Clients.Group(TeacherGroup(roomId)).StudentLocked(message);
        if (!string.IsNullOrEmpty(student.ConnectionId))
        {
            await Clients.Client(student.ConnectionId).StudentLocked(message);
        }
    }

    private static string TeacherGroup(string roomId) => $"room:{roomId}:teacher";

    private static string StudentsGroup(string roomId) => $"room:{roomId}:students";

    // Returns the room only if the current connection is the active teacher
    // session for that room. Centralises the authorization gate used by every
    // teacher-only hub method; logs a warning on mismatch so abuse is visible.
    private async Task<Room?> GetAuthorizedTeacherRoomAsync(string roomId)
    {
        var room = await _roomStateManager.GetRoomAsync(roomId);
        if (room == null)
        {
            _logger.LogWarning("Room not found: {RoomId}", roomId);
            return null;
        }

        if (!IsAuthorizedTeacher(room))
        {
            _logger.LogWarning(
                "Rejected teacher action in room {RoomId} from {ConnectionId}: not the active teacher session",
                roomId, Context.ConnectionId);
            return null;
        }

        return room;
    }

    private bool IsAuthorizedTeacher(Room room) =>
        !string.IsNullOrEmpty(room.TeacherSessionId) &&
        room.TeacherSessionId == Context.ConnectionId &&
        SignedInUser.CanTeach(room.OwnerId, CurrentUser, Auth);

    private static ParticipantJoined ToParticipantJoined(Student student) => new()
    {
        StudentId = student.StudentId,
        DisplayName = student.DisplayName,
        ConnectedAt = student.ConnectedAt,
        InputMode = student.InputMode,
        BoardAspect = student.BoardAspect,
        HasAnswered = student.HasAnswered,
        ConfidenceLevel = student.ConfidenceLevel,
        IsLocked = student.IsLocked,
        IsConnected = student.IsConnected
    };

    // While a student's board is spotlighted, the other students get its messages too.
    private IWhiteboardClient? SpotlightViewers(Room room, Student student) =>
        room.SpotlightStudentId == student.StudentId
            ? Clients.GroupExcept(StudentsGroup(room.RoomId), [student.ConnectionId])
            : null;

    private static SpotlightChanged ToSpotlightChanged(Room room, bool forTeacher)
    {
        var student = room.SpotlightStudentId == null
            ? null
            : room.FindParticipant(s => s.StudentId == room.SpotlightStudentId);
        return new SpotlightChanged
        {
            StudentId = student?.StudentId,
            DisplayName = student != null && (forTeacher || room.SpotlightShowName) ? student.DisplayName : null,
            ShowName = student != null && room.SpotlightShowName,
            BoardAspect = student?.BoardAspect
        };
    }

    private static async Task SendSpotlightAsync(IHubClients<IWhiteboardClient> clients, Room room)
    {
        await clients.Group(TeacherGroup(room.RoomId)).SpotlightChanged(ToSpotlightChanged(room, forTeacher: true));
        await clients.Group(StudentsGroup(room.RoomId)).SpotlightChanged(ToSpotlightChanged(room, forTeacher: false));
    }

    // The spotlighted student left the room: stop showing their board.
    private static async Task EndSpotlightIfShowingAsync(IHubClients<IWhiteboardClient> clients, Room room, string studentId)
    {
        if (room.SpotlightStudentId != studentId) return;
        room.SpotlightStudentId = null;
        room.SpotlightShowName = false;
        await SendSpotlightAsync(clients, room);
    }

    private static ShapeDrawn ToShapeDrawn(Shape shape) => new()
    {
        ShapeId = shape.ShapeId,
        StudentId = shape.StudentId,
        Type = shape.Type,
        Points = shape.Points,
        Color = shape.Color,
        LineWidth = shape.LineWidth,
        BackgroundType = shape.BackgroundType,
        PaperColor = shape.PaperColor,
        IsComplete = shape.IsComplete
    };
}
