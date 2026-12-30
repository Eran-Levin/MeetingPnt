import { GroupStatus } from '@meetingpnt/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { groupsApi } from '../api/groupsApi';
import { faceStore } from '../features/faceScan/faceStore';
import { useAuthStore } from '../store/authStore';
import { loadPendingMarks, sendPendingMarks, usePendingMarks } from './pendingMarks';

const RETRY_MS = 20_000;

/** Keeps trying to send roll-call marks made without signal, for as long as any are waiting. */
export function usePendingMarksSender() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);
  const waiting = usePendingMarks((s) => Object.keys(s.marks).length > 0);

  useEffect(() => {
    if (!userId) return;
    loadPendingMarks(userId)
      .then(() => sendPendingMarks(queryClient))
      .catch(() => undefined);
  }, [userId, queryClient]);

  useEffect(() => {
    if (!userId || !waiting) return;
    const timer = setInterval(() => void sendPendingMarks(queryClient), RETRY_MS);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sendPendingMarks(queryClient);
    });
    return () => {
      clearInterval(timer);
      appState.remove();
    };
  }, [userId, waiting, queryClient]);
}

/** A trip that closed takes its faces with it, the next time the leader opens the app with signal. */
export function useFaceCleanup() {
  const userId = useAuthStore((s) => s.user?.id);
  useEffect(() => {
    if (!userId) return;
    groupsApi
      .list()
      .then(({ groups }) =>
        faceStore.keepGroups(
          new Set(groups.filter((g) => g.leaderId === userId && g.status !== GroupStatus.Completed).map((g) => g.id)),
        ),
      )
      .catch(() => undefined);
  }, [userId]);
}
