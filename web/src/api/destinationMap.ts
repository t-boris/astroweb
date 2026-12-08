import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import type {
  DestinationMapRequest,
  DestinationMapResponse,
} from "@astroweb/chart-core";

/**
 * Fetch Swiss Ephemeris sky snapshot(s), nominal/window solar-return instants,
 * and current-city reference for the Global Destination Map (Relocation or Birthday mode).
 */
export async function fetchDestinationMap(
  payload: DestinationMapRequest,
): Promise<DestinationMapResponse> {
  const fn = httpsCallable<DestinationMapRequest, DestinationMapResponse>(
    functions,
    "getDestinationMap",
  );
  const result = await fn(payload);
  return result.data;
}
