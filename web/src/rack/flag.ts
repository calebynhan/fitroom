import { OWN_SERVER } from '../tryon/space';

export function rackOn(flag: string | undefined, ownServer: unknown): boolean {
  return flag === '1' && ownServer !== null;
}

export const RACK_ON = rackOn(import.meta.env.VITE_RACK, OWN_SERVER);
