import { useEffect, useState } from 'react';
import { HubConnection } from '@microsoft/signalr';
import { createSignalRConnection } from '../services/signalr';
import { CreateRoomResponse } from '../shared/types/messages';
import Modal from '../shared/components/Modal';
import { HubMethods } from '../shared/constants/hubContract';
import { storeTeacherToken } from './teacherTokenStore';
import { fetchStaffCodeRequired, hubErrorMessage, readRememberedStaffCode, rememberStaffCode } from './staffCode';

interface RoomCreatePageProps {
  onRoomCreated: (roomId: string, roomName: string, joinToken: string, joinUrl: string) => void;
}

function RoomCreatePage({ onRoomCreated }: RoomCreatePageProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staffCodeRequired, setStaffCodeRequired] = useState(false);
  const [staffCode, setStaffCode] = useState(readRememberedStaffCode);
  const [rememberCode, setRememberCode] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void fetchStaffCodeRequired().then(required => {
      if (!cancelled) setStaffCodeRequired(required);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleOpenModal = () => {
    setIsModalOpen(true);
    setRoomName('');
    setError(null);
  };

  const handleCloseModal = () => {
    if (!isCreating) {
      setIsModalOpen(false);
      setRoomName('');
      setError(null);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!roomName.trim()) {
      setError('Please enter a room name');
      return;
    }
    if (staffCodeRequired && !staffCode.trim()) {
      setError('Please enter the staff code');
      return;
    }

    setIsCreating(true);
    setError(null);

    let connection: HubConnection | null = null;

    try {
      connection = createSignalRConnection('/hub/whiteboard');
      await connection.start();

      const response: CreateRoomResponse = await connection.invoke(
        HubMethods.CreateRoomWithCode,
        roomName.trim(),
        staffCodeRequired ? staffCode.trim() : null,
      );
      if (staffCodeRequired) rememberStaffCode(rememberCode ? staffCode.trim() : null);

      let joinUrl = response.joinUrl;
      if (import.meta.env.DEV) {
        const parsed = new URL(joinUrl);
        joinUrl = `${window.location.origin}${parsed.pathname}${parsed.search}`;
      }

      if (!response.teacherToken) {
        throw new Error('Server did not issue a teacher token; aborting.');
      }
      storeTeacherToken(response.roomId, response.teacherToken);

      onRoomCreated(response.roomId, response.roomName, response.joinToken, joinUrl);
    } catch (err) {
      console.error('Failed to create room:', err);
      const message = hubErrorMessage(err);
      if (message && /staff code/i.test(message)) {
        rememberStaffCode(null); // A remembered code that no longer works is forgotten.
        setStaffCodeRequired(true);
      }
      setError(message ?? 'Failed to create room. Please try again.');
      setIsCreating(false);

      if (connection) {
        await connection.stop();
      }
    }
  };

  return (
    <>
      <div className="create-room-container">
        <h1>WhitePad Teacher</h1>
        <button
          type="button"
          className="create-room-btn"
          onClick={handleOpenModal}
        >
          Create Room
        </button>
        <nav className="create-room-links" aria-label="Server tools">
          <a href="/status" target="_blank" rel="noopener">Server status</a>
          <span aria-hidden="true">·</span>
          <a href="/check" target="_blank" rel="noopener">Connection check</a>
        </nav>
      </div>

      <Modal isOpen={isModalOpen} onClose={handleCloseModal} title="Create New Room">
        <form onSubmit={handleCreateRoom}>
          <div className="form-group">
            <label htmlFor="roomName">Room Name</label>
            <input
              id="roomName"
              type="text"
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="e.g., Math Class - Period 3"
              disabled={isCreating}
              autoFocus
              maxLength={100}
            />
            <p className="form-hint">This name will be shown to students and on the projector</p>
          </div>

          {staffCodeRequired && (
            <div className="form-group">
              <label htmlFor="staffCode">Staff code</label>
              <input
                id="staffCode"
                type="password"
                value={staffCode}
                onChange={(e) => setStaffCode(e.target.value)}
                disabled={isCreating}
                autoComplete="off"
                maxLength={200}
              />
              <label className="form-checkbox">
                <input
                  type="checkbox"
                  checked={rememberCode}
                  onChange={(e) => setRememberCode(e.target.checked)}
                  disabled={isCreating}
                />
                Remember on this computer
              </label>
              <p className="form-hint">Ask your WhitePad administrator for the code.</p>
            </div>
          )}

          {error && <p className="error-message">{error}</p>}

          <div className="modal-actions">
            <button
              type="button"
              className="button secondary"
              onClick={handleCloseModal}
              disabled={isCreating}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="button primary"
              disabled={isCreating || !roomName.trim() || (staffCodeRequired && !staffCode.trim())}
            >
              {isCreating ? 'Creating...' : 'Create Room'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export default RoomCreatePage;
