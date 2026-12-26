'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { requestData } from '@/lib/client-request';

export function useResource<T>(url: string | null, refreshMs = 0) {
    const [state, setState] = useState<{ data: T | null; loading: boolean; error: unknown }>({ data: null, loading: !!url, error: null });
    const revision = useRef(0);
    const fetchResource = useCallback(async (background: boolean) => {
        const version = ++revision.current;
        if (!url) { setState({ data: null, loading: false, error: null }); return; }
        if (!background) setState(current => ({ ...current, loading: true, error: null }));
        try {
            const data = await requestData<T>(url);
            if (version === revision.current) setState({ data, loading: false, error: null });
        } catch (error) {
            if (version === revision.current) setState(current => ({ ...current, loading: false, error }));
        }
    }, [url]);
    const reload = useCallback(() => fetchResource(false), [fetchResource]);
    useEffect(() => {
        if (!url || !refreshMs || state.loading || state.error) return;
        let busy = false;
        const refresh = async () => {
            if (busy || document.visibilityState !== 'visible') return;
            busy = true;
            try { await fetchResource(true); } finally { busy = false; }
        };
        const timer = window.setInterval(refresh, refreshMs);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [url, refreshMs, state.loading, state.error, fetchResource]);
    useEffect(() => {
        const requestRevision = revision;
        setState({ data: null, loading: !!url, error: null });
        void reload();
        return () => { requestRevision.current++; };
    }, [url, reload]);
    return { ...state, reload };
}
