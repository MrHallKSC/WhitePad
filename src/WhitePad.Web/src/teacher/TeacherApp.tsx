import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import RoomCreatePage from './RoomCreatePage';
import RoomDashboard, { ViewMode } from './RoomDashboard';
import {
  clearTeacherRoom,
  clearTeacherToken,
  readTeacherRoom,
  readTeacherToken,
  storeTeacherRoom,
} from './teacherTokenStore';
import VersionBadge from './VersionBadge';

// The open room lives in the URL (/teacher?roomId=...&view=viewer) and its
// details/token in sessionStorage, so refreshing the dashboard mid-lesson
// rejoins the same room instead of dropping back to "Create Room".
function TeacherApp() {
  const [searchParams, setSearchParams] = useSearchParams();
  const roomId = searchParams.get('roomId');
  const viewMode: ViewMode = searchParams.get('view') === 'viewer' ? 'viewer' : 'join';
  // Bumped when the stored room details change (a new join code), to re-read them.
  const [, setRoomRevision] = useState(0);
  const room = roomId && readTeacherToken(roomId) ? readTeacherRoom(roomId) : null;

  const handleJoinCodeChanged = useCallback((joinToken: string, joinUrl: string) => {
    if (!roomId) return;
    const current = readTeacherRoom(roomId);
    if (!current) return;
    storeTeacherRoom(roomId, { ...current, joinToken, joinUrl });
    setRoomRevision(r => r + 1);
  }, [roomId]);

  const handleViewModeChange = useCallback((mode: ViewMode) => {
    if (!roomId) return;
    setSearchParams(mode === 'viewer' ? { roomId, view: 'viewer' } : { roomId }, { replace: true });
  }, [roomId, setSearchParams]);

  const handleLeaveRoom = useCallback(() => {
    if (roomId) {
      clearTeacherToken(roomId);
      clearTeacherRoom(roomId);
    }
    setSearchParams({}, { replace: true });
  }, [roomId, setSearchParams]);

  if (!roomId || !room) {
    return (
      <>
        <RoomCreatePage onRoomCreated={(id, name, token, url) => {
          storeTeacherRoom(id, { roomName: name, joinToken: token, joinUrl: url });
          setSearchParams({ roomId: id });
        }} />
        <VersionBadge />
      </>
    );
  }

  return (
    <>
      <RoomDashboard
        key={roomId}
        roomId={roomId}
        roomName={room.roomName}
        joinToken={room.joinToken}
        joinUrl={room.joinUrl}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        onLeaveRoom={handleLeaveRoom}
        onJoinCodeChanged={handleJoinCodeChanged}
      />
      <VersionBadge />
    </>
  );
}

export default TeacherApp;
