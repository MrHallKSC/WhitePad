import JoinMode from './JoinMode';
import { HubMethods } from '../shared/constants/hubContract';
import type { NewJoinCodeResponse } from '../shared/types/messages';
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
  onJoinCodeChanged: (joinToken: string, joinUrl: string) => void;
}

function RoomDashboard({
  roomId,
  roomName,
  joinToken,
  joinUrl,
  viewMode,
  onViewModeChange,
  onLeaveRoom,
  onJoinCodeChanged,
}: RoomDashboardProps) {
  const { connection, students, boards, error, status, currentQuestion } = useTeacherRoomConnection(roomId);

  const handleNewJoinCode = async () => {
    if (!connection || status !== 'connected') {
      throw new Error('Not connected to the server. Try again in a moment.');
    }
    const response: NewJoinCodeResponse = await connection.invoke(HubMethods.NewJoinCode, roomId);
    if (!response.success || !response.joinToken || !response.joinUrl) {
      throw new Error(response.error || 'Could not make a new join code');
    }
    onJoinCodeChanged(response.joinToken, response.joinUrl);
  };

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
          onNewJoinCode={handleNewJoinCode}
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
