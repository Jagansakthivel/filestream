export interface MeasuredNetworkStats {
  selectedCandidateType: string | null;
  rttMs: number | null;
}

/**
 * Reads actual WebRTC transport statistics via RTCPeerConnection.getStats().
 * Never fabricates RTT or candidate types.
 */
export async function readNetworkStats(
  pc: RTCPeerConnection | null
): Promise<MeasuredNetworkStats> {
  if (!pc || pc.connectionState === "closed") {
    return { selectedCandidateType: null, rttMs: null };
  }

  try {
    const stats = await pc.getStats();
    let selectedPair: Record<string, any> | null = null;
    const localCandidates = new Map<string, Record<string, any>>();

    stats.forEach((report) => {
      if (report.type === "local-candidate") {
        localCandidates.set(report.id, report);
      } else if (report.type === "candidate-pair" && report.selected) {
        selectedPair = report;
      } else if (
        report.type === "transport" &&
        report.selectedCandidatePairId
      ) {
        const pair = stats.get(report.selectedCandidatePairId);
        if (pair) selectedPair = pair;
      }
    });

    if (!selectedPair) {
      return { selectedCandidateType: null, rttMs: null };
    }

    const local = localCandidates.get((selectedPair as any).localCandidateId);
    const candidateType =
      typeof local?.candidateType === "string" ? local.candidateType : null;
    const rttMs =
      typeof (selectedPair as any).currentRoundTripTime === "number"
        ? (selectedPair as any).currentRoundTripTime * 1000
        : null;

    return { selectedCandidateType: candidateType, rttMs };
  } catch {
    return { selectedCandidateType: null, rttMs: null };
  }
}
