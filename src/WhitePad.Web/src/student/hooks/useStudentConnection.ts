import { useCallback, useEffect, useRef, useState } from 'react';
import { HubConnection, HubConnectionState } from '@microsoft/signalr';
import { ConnectionStatus, createSignalRConnection } from '../../services/signalr';
import { HubEvents } from '../../shared/constants/hubContract';
import { useLatest } from '../../shared/hooks/useLatest';

type StudentConnectionState = {
  connection: HubConnection | null;
  error: string | null;
  status: ConnectionStatus;
  // Manually restart a connection that has fully closed (or never opened).
  reconnect: () => Promise<void>;
};

type UseStudentConnectionOptions = {
  onKicked: () => void;
  // Called after the transport comes back. The server gives a reconnected
  // socket a new connection id, so the caller must re-identify the student.
  onReconnected: () => void;
};

export function useStudentConnection({
  onKicked,
  onReconnected,
}: UseStudentConnectionOptions): StudentConnectionState {
  const [connection, setConnection] = useState<HubConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const connRef = useRef<HubConnection | null>(null);
  const onKickedRef = useLatest(onKicked);
  const onReconnectedRef = useLatest(onReconnected);

  useEffect(() => {
    let isDisposed = false;
    const conn = createSignalRConnection('/hub/whiteboard');
    connRef.current = conn;

    const handleKicked = () => onKickedRef.current();
    conn.on(HubEvents.Kicked, handleKicked);

    conn.onreconnecting(() => {
      if (!isDisposed) setStatus('reconnecting');
    });
    conn.onreconnected(() => {
      if (isDisposed) return;
      setStatus('connected');
      onReconnectedRef.current();
    });
    conn.onclose(() => {
      if (!isDisposed) setStatus('disconnected');
    });

    const setupConnection = async () => {
      try {
        await conn.start();

        if (isDisposed) {
          await conn.stop();
          return;
        }

        setStatus('connected');
        setConnection(conn);
      } catch (err) {
        if (isDisposed) return;
        console.error('Failed to connect:', err);
        setStatus('disconnected');
        setError('Failed to connect to room');
      }
    };

    setupConnection();

    return () => {
      isDisposed = true;
      connRef.current = null;
      conn.off(HubEvents.Kicked, handleKicked);
      conn.stop();
    };
  }, [onKickedRef, onReconnectedRef]);

  const reconnect = useCallback(async () => {
    const conn = connRef.current;
    if (!conn || conn.state !== HubConnectionState.Disconnected) return;

    setStatus('connecting');
    try {
      await conn.start();
      if (connRef.current !== conn) return;
      setStatus('connected');
      setError(null);
      setConnection(conn);
      onReconnectedRef.current();
    } catch (err) {
      console.error('Failed to reconnect:', err);
      if (connRef.current === conn) setStatus('disconnected');
    }
  }, [onReconnectedRef]);

  return { connection, error, status, reconnect };
}
