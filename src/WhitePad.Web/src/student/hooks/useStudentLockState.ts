import { Dispatch, SetStateAction, useEffect, useState } from 'react';
import { HubConnection } from '@microsoft/signalr';
import { StudentLocked } from '../../shared/types/messages';
import { HubEvents } from '../../shared/constants/hubContract';

type StudentLockState = {
  isLocked: boolean;
  setIsLocked: Dispatch<SetStateAction<boolean>>;
};

type UseStudentLockStateOptions = {
  connection: HubConnection;
  studentId: string;
  initialIsLocked?: boolean;
  // Changes whenever the server re-confirms the session; re-applies
  // initialIsLocked even if its value is unchanged (we may have missed
  // StudentLocked messages while offline).
  resetKey?: number;
};

export function useStudentLockState({
  connection,
  studentId,
  initialIsLocked = false,
  resetKey = 0,
}: UseStudentLockStateOptions): StudentLockState {
  const [isLocked, setIsLocked] = useState(initialIsLocked);

  useEffect(() => {
    setIsLocked(initialIsLocked);
  }, [studentId, initialIsLocked, resetKey]);

  useEffect(() => {
    const handleStudentLocked = (message: StudentLocked) => {
      if (message.studentId === studentId) {
        setIsLocked(message.isLocked);
      }
    };

    connection.on(HubEvents.StudentLocked, handleStudentLocked);
    return () => {
      connection.off(HubEvents.StudentLocked, handleStudentLocked);
    };
  }, [connection, studentId]);

  return {
    isLocked,
    setIsLocked,
  };
}
