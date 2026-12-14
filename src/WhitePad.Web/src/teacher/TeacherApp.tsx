import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import RoomCreatePage from './RoomCreatePage';
import RoomDashboard, { ViewMode } from './RoomDashboard';
import {
  forgetTeacherRoom,
  readTeacherRoom,
  readTeacherToken,
  storeTeacherRoom,
  touchTeacherRoom,
} from './teacherTokenStore';
import VersionBadge from './VersionBadge';

// Dashboards in other tabs of this browser say when they open a room, so only
// one of them holds it (two would keep taking the teacher's place from each other).
const TAB_CHANNEL = 'whitepad:teacher-tabs';
type TabMessage = { type: 'opened'; roomId: string; tabId: string };

function newTabId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random()}`;
  }
}

// The open room lives in the URL (/teacher?roomId=...&view=viewer) and its
// details/token in this browser's storage, so refreshing the dashboard
// mid-lesson rejoins the same room, and a closed tab can reopen it from the
// start page's "Your rooms".
function TeacherApp() {
  const [searchParams, setSearchParams] = useSearchParams();
  const roomId = searchParams.get('roomId');
  const viewMode: ViewMode = searchParams.get('view') === 'viewer' ? 'viewer' : 'join';
  // Bumped when the stored room details change (a new join code), to re-read them.
  const [, setRoomRevision] = useState(0);
  const room = roomId && readTeacherToken(roomId) ? readTeacherRoom(roomId) : null;
  const hasRoom = room !== null;
  const [tabId] = useState(newTabId);
  // The room another tab has opened since, so this one stepped aside.
  const [openElsewhere, setOpenElsewhere] = useState<string | null>(null);
  const showDashboard = roomId !== null && hasRoom && openElsewhere !== roomId;

  useEffect(() => {
    if (!showDashboard || !roomId) return;
    touchTeacherRoom(roomId);
    const keepOnList = () => touchTeacherRoom(roomId);
    window.addEventListener('pagehide', keepOnList);

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(TAB_CHANNEL);
      channel.onmessage = (event: MessageEvent<TabMessage>) => {
        const message = event.data;
        if (message?.type === 'opened' && message.roomId === roomId && message.tabId !== tabId) {
          setOpenElsewhere(roomId);
        }
      };
      channel.postMessage({ type: 'opened', roomId, tabId } satisfies TabMessage);
    } catch {
      // No BroadcastChannel (very old browsers): tabs aren't coordinated.
    }
    return () => {
      window.removeEventListener('pagehide', keepOnList);
      channel?.close();
    };
  }, [showDashboard, roomId, tabId]);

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
    if (roomId) forgetTeacherRoom(roomId);
    setSearchParams({}, { replace: true });
  }, [roomId, setSearchParams]);

  if (!roomId || !room) {
    return (
      <>
        <RoomCreatePage
          onRoomCreated={(id, name, token, url) => {
            storeTeacherRoom(id, { roomName: name, joinToken: token, joinUrl: url });
            setSearchParams({ roomId: id });
          }}
          onReopenRoom={id => {
            setOpenElsewhere(null);
            setSearchParams({ roomId: id, view: 'viewer' });
          }}
        />
        <VersionBadge />
      </>
    );
  }

  if (!showDashboard) {
    return (
      <div className="td-page td-centred">
        <div className="td-card td-error-card">
          <h1>Open in another tab</h1>
          <p className="td-muted td-elsewhere-text">
            <strong>{room.roomName}</strong> is open in another tab or window, so this one has let it go.
          </p>
          <div className="td-elsewhere-actions">
            <button type="button" className="td-btn primary" onClick={() => setOpenElsewhere(null)}>Use it here</button>
            <button type="button" className="td-btn" onClick={() => setSearchParams({}, { replace: true })}>Start page</button>
          </div>
        </div>
      </div>
    );
  }

  return (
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
  );
}

export default TeacherApp;
