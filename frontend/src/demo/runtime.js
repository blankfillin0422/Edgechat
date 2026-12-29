import { requestDemo } from './api.js';
import { connectDemoInboxSocket, connectDemoRoomSocket } from './realtime.js';
import { getDemoFileUrl, resetDemoState } from './state.js';

export const isDemoMode = true;
export const runtimeSessionToken = 'edgechat-demo-session';
export const requestRuntime = requestDemo;
export const getRuntimeFileUrl = getDemoFileUrl;
export const connectRuntimeRoomSocket = connectDemoRoomSocket;
export const connectRuntimeInboxSocket = connectDemoInboxSocket;

export function resetRuntime() {
  resetDemoState();
}
