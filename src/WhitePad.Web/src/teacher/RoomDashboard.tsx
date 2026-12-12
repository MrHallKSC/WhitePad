import JoinMode from './JoinMode';
import ViewerMode from './ViewerMode';
import { useTeacherRoomConnection } from './hooks/useTeacherRoomConnection';
import ConnectionBanner from '../shared/components/ConnectionBanner';

export type ViewMode = 'join' | 'viewer';

interface RoomDashboardProps {
  roomId: string;
  roomName: string;
  joinToken: string;
  joinUrl: string;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onLeaveRoom: () => void;
}

function RoomDashboard({
  roomId,
  roomName,
  joinToken,
  joinUrl,
  viewMode,
  onViewModeChange,
  onLeaveRoom,
}: RoomDashboardProps) {
  const { connection, students, boards, error, status, currentQuestion } = useTeacherRoomConnection(roomId);

  if (error) {
    return (
      <div className="dashboard-container">
        <p className="error-message">{error}</p>
        <button type="button" className="button primary" onClick={onLeaveRoom}>
          Create a new room
        </button>
      </div>
    );
  }

  return (
    <div className="dashboard-container">
      <ConnectionBanner status={status} onRetry={() => window.location.reload()} />
      {viewMode === 'join' && (
        <JoinMode
          roomName={roomName}
          joinToken={joinToken}
          joinUrl={joinUrl}
          students={students}
          onSwitchToViewer={() => onViewModeChange('viewer')}
        />
      )}
      {viewMode === 'viewer' && (
        <ViewerMode
          roomName={roomName}
          roomId={roomId}
          joinUrl={joinUrl}
          students={students}
          boards={boards}
          connection={connection}
          serverQuestion={currentQuestion}
          onSwitchToJoin={() => onViewModeChange('join')}
        />
      )}
    </div>
  );
}

export default RoomDashboard;
