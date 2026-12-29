import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Shield, RefreshCw, AlertTriangle, Loader2, ExternalLink } from 'lucide-react';
import { api } from '../services/api.ts';
import { useAuth } from '../contexts/AuthContext.tsx';

type GuardianConnectionState =
  | 'loading_config'
  | 'waiting_for_guardian'
  | 'authenticating'
  | 'authenticated'
  | 'unconfigured'
  | 'error';

const READY_MESSAGE_TYPES = new Set([
  'GUARDIAN_READY',
  'GUARDIAN_SSO_READY'
]);

const REFRESH_MESSAGE_TYPES = new Set([
  'GUARDIAN_TOKEN_EXPIRED',
  'GUARDIAN_REQUEST_TOKEN',
  'GUARDIAN_TOKEN_REFRESH'
]);

const AUTH_ACK_MESSAGE_TYPES = new Set([
  'GUARDIAN_SSO_AUTHENTICATED',
  'GUARDIAN_AUTHENTICATED',
  'GUARDIAN_AUTH_SUCCESS'
]);

const MAX_AUTO_ISSUES_PER_WINDOW = 3;
const RATE_WINDOW_MS = 60_000;
const COLD_START_HINT_MS = 5_000;

function parseSafeOrigin(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export const GuardianPage: React.FC = () => {
  const { user } = useAuth();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const issueTimestampsRef = useRef<number[]>([]);
  const mountedRef = useRef<boolean>(true);
  const expectedOriginRef = useRef<string | null>(null);

  const [guardianUrl, setGuardianUrl] = useState<string | null>(null);
  const [serverConfigured, setServerConfigured] = useState<boolean>(true);
  const [connectionState, setConnectionState] = useState<GuardianConnectionState>('loading_config');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [showColdStartHint, setShowColdStartHint] = useState<boolean>(false);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);

  const expectedOrigin = useMemo(() => parseSafeOrigin(guardianUrl), [guardianUrl]);

  useEffect(() => {
    expectedOriginRef.current = expectedOrigin;
  }, [expectedOrigin]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadConfig = useCallback(async () => {
    setConnectionState('loading_config');
    setErrorMessage(null);
    setShowColdStartHint(false);

    try {
      const config = await api.guardian.getConfig();
      if (!mountedRef.current) return;

      const safeOrigin = parseSafeOrigin(config.guardianUrl);
      if (!safeOrigin) {
        setConnectionState('error');
        setErrorMessage('The configured Guardian service URL is invalid.');
        return;
      }

      setGuardianUrl(config.guardianUrl);
      setServerConfigured(config.configured);

      if (!config.configured) {
        setConnectionState('unconfigured');
        setErrorMessage(
          'Guardian Single Sign-On is not yet configured on the server. Add FACTORYOPS_BRIDGE_JWT_SECRET in environment secrets matching the Guardian service.'
        );
        return;
      }

      setConnectionState('waiting_for_guardian');
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : 'Unable to reach FactoryOps server to load Guardian configuration.';
      setConnectionState('error');
      setErrorMessage(msg);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  // Surface a helpful cold-start notice if Guardian on Render takes a few seconds to wake up
  useEffect(() => {
    if (connectionState !== 'waiting_for_guardian') {
      setShowColdStartHint(false);
      return;
    }

    const timer = window.setTimeout(() => {
      if (mountedRef.current) {
        setShowColdStartHint(true);
      }
    }, COLD_START_HINT_MS);

    return () => window.clearTimeout(timer);
  }, [connectionState, iframeKey]);

  const notifyGuardianLogout = useCallback(() => {
    const origin = expectedOriginRef.current;
    const targetWindow = iframeRef.current?.contentWindow;
    if (origin && targetWindow) {
      targetWindow.postMessage({ type: 'GUARDIAN_LOGOUT' }, origin);
    }
    setIsLoggingOut(true);
  }, []);

  // Propagate FactoryOps logout immediately to Guardian before session teardown
  useEffect(() => {
    const handleLogout = () => {
      notifyGuardianLogout();
    };
    window.addEventListener('factoryops:logout', handleLogout);
    return () => window.removeEventListener('factoryops:logout', handleLogout);
  }, [notifyGuardianLogout]);

  const issueAndPostBridgeToken = useCallback(async () => {
    if (inFlightRef.current || isLoggingOut) {
      return;
    }

    const targetOrigin = expectedOriginRef.current;
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetOrigin || !targetWindow) {
      return;
    }

    const now = Date.now();
    issueTimestampsRef.current = issueTimestampsRef.current.filter(ts => now - ts < RATE_WINDOW_MS);
    if (issueTimestampsRef.current.length >= MAX_AUTO_ISSUES_PER_WINDOW) {
      setConnectionState('error');
      setErrorMessage(
        'Guardian requested SSO authentication too many times in a short period. Use Retry to restart the connection.'
      );
      return;
    }

    inFlightRef.current = true;
    issueTimestampsRef.current.push(now);
    setConnectionState('authenticating');
    setErrorMessage(null);

    try {
      const issued = await api.guardian.getBridgeToken();
      if (!mountedRef.current) return;

      const responseOrigin = parseSafeOrigin(issued.guardianUrl);
      if (!responseOrigin || responseOrigin !== targetOrigin) {
        setConnectionState('error');
        setErrorMessage('Guardian origin mismatch detected. SSO token was not dispatched.');
        return;
      }

      const activeWindow = iframeRef.current?.contentWindow;
      if (!activeWindow) return;

      activeWindow.postMessage(
        {
          type: 'GUARDIAN_SSO_TOKEN',
          token: issued.token,
          expiresIn: issued.expiresIn
        },
        targetOrigin
      );

      setConnectionState('authenticated');
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const errObj = err as { status?: number; message?: string };
      if (errObj?.status === 503) {
        setServerConfigured(false);
        setConnectionState('unconfigured');
        setErrorMessage(
          'Guardian Single Sign-On is not yet configured on the server. Add FACTORYOPS_BRIDGE_JWT_SECRET in environment secrets matching the Guardian service.'
        );
        return;
      }
      setConnectionState('error');
      setErrorMessage(errObj?.message || 'Failed to authenticate with FactoryOps Guardian.');
    } finally {
      inFlightRef.current = false;
    }
  }, [isLoggingOut]);

  // Strict origin + window source validation for all incoming postMessage events
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const targetOrigin = expectedOriginRef.current;
      const targetWindow = iframeRef.current?.contentWindow;

      if (!targetOrigin || !targetWindow) return;
      if (event.origin !== targetOrigin) return;
      if (event.source !== targetWindow) return;

      const data = event.data as { type?: unknown } | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

      if (READY_MESSAGE_TYPES.has(data.type) || REFRESH_MESSAGE_TYPES.has(data.type)) {
        issueAndPostBridgeToken();
        return;
      }

      if (AUTH_ACK_MESSAGE_TYPES.has(data.type)) {
        setConnectionState('authenticated');
        setErrorMessage(null);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [issueAndPostBridgeToken]);

  const handleIframeLoad = () => {
    // Wait for Guardian to send GUARDIAN_READY / GUARDIAN_SSO_READY before sending the token
    if (connectionState === 'authenticated') {
      setConnectionState('waiting_for_guardian');
    }
  };

  const handleReload = () => {
    issueTimestampsRef.current = [];
    inFlightRef.current = false;
    setErrorMessage(null);
    setShowColdStartHint(false);
    setIsLoggingOut(false);

    if (!guardianUrl || !serverConfigured) {
      loadConfig();
      return;
    }

    setConnectionState('waiting_for_guardian');
    setIframeKey(prev => prev + 1);
  };

  const statusText = (() => {
    switch (connectionState) {
      case 'loading_config':
        return 'Loading Guardian module';
      case 'waiting_for_guardian':
        return 'Waiting for Guardian SSO handshake';
      case 'authenticating':
        return 'Establishing Single Sign-On session';
      case 'authenticated':
        return `Signed in as ${user?.name || user?.email || 'authenticated user'}`;
      case 'unconfigured':
        return 'SSO secret not configured';
      case 'error':
        return 'Connection issue';
      default:
        return 'Ready';
    }
  })();

  const shouldRenderIframe = Boolean(guardianUrl && expectedOrigin && serverConfigured && !isLoggingOut);

  return (
    <div className="max-w-[1850px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 flex flex-col gap-4">
      <div className="bg-white border border-slate-200/90 rounded-xl px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#0E79B2]/10 text-[#0E79B2] flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-[#191923] truncate">
              FactoryOps Guardian
            </h1>
            <p className="text-xs text-slate-500 truncate">{statusText}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${connectionState === 'authenticating' || connectionState === 'loading_config' ? 'animate-spin' : ''}`} />
            <span>Reload</span>
          </button>
        </div>
      </div>

      {connectionState === 'unconfigured' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-amber-900">Guardian SSO Not Configured</h2>
              <p className="text-xs text-amber-800 mt-1 max-w-2xl">
                {errorMessage || 'Set FACTORYOPS_BRIDGE_JWT_SECRET in the server environment secrets to match the Guardian service.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadConfig}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-lg hover:bg-amber-100/70 transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Check Again</span>
          </button>
        </div>
      )}

      {connectionState === 'error' && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-rose-900">Unable to Connect to Guardian</h2>
              <p className="text-xs text-rose-800 mt-1 max-w-2xl">{errorMessage}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleReload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-900 bg-white border border-rose-300 rounded-lg hover:bg-rose-100/70 transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {shouldRenderIframe && guardianUrl && (
        <div className="relative bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-2xs min-h-[calc(100vh-230px)]">
          {(connectionState === 'waiting_for_guardian' || connectionState === 'authenticating') && (
            <div className="absolute inset-0 z-10 bg-white/95 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center gap-3">
              <Loader2 className="w-7 h-7 text-[#0E79B2] animate-spin" />
              <div className="space-y-1 max-w-md">
                <p className="text-sm font-semibold text-[#191923]">
                  {connectionState === 'authenticating'
                    ? 'Signing you into FactoryOps Guardian...'
                    : 'Connecting to FactoryOps Guardian...'}
                </p>
                {showColdStartHint && (
                  <p className="text-xs text-slate-500">
                    The Guardian service may be waking up from standby. This can take up to a minute on the first request.
                  </p>
                )}
              </div>
              {showColdStartHint && (
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleReload}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0E79B2] bg-[#0E79B2]/5 border border-[#0E79B2]/20 rounded-lg hover:bg-[#0E79B2]/10 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Connection</span>
                  </button>
                  <a
                    href={guardianUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Service Status</span>
                  </a>
                </div>
              )}
            </div>
          )}

          <iframe
            key={iframeKey}
            ref={iframeRef}
            src={guardianUrl}
            title="FactoryOps Guardian"
            onLoad={handleIframeLoad}
            className="w-full h-[calc(100vh-230px)] min-h-[620px] border-0 block"
            allow="clipboard-read; clipboard-write"
          />
        </div>
      )}

      {connectionState === 'loading_config' && (
        <div className="bg-white border border-slate-200/90 rounded-xl min-h-[420px] flex flex-col items-center justify-center gap-3 text-slate-500">
          <Loader2 className="w-6 h-6 text-[#0E79B2] animate-spin" />
          <span className="text-xs font-medium">Loading FactoryOps Guardian...</span>
        </div>
      )}
    </div>
  );
};
