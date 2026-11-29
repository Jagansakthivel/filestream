/**
 * Backpressure controller using RTCDataChannel.bufferedAmount and bufferedAmountLowThreshold.
 */
export class FlowController {
  private readonly highWatermarkBytes: number;
  private readonly lowWatermarkBytes: number;
  private peakBufferedBytes = 0;

  constructor(highWatermarkBytes = 1024 * 1024, lowWatermarkBytes = 256 * 1024) {
    if (lowWatermarkBytes >= highWatermarkBytes) {
      throw new Error("lowWatermarkBytes must be less than highWatermarkBytes");
    }
    this.highWatermarkBytes = highWatermarkBytes;
    this.lowWatermarkBytes = lowWatermarkBytes;
  }

  get peakBufferedAmount(): number {
    return this.peakBufferedBytes;
  }

  configureChannel(dc: Pick<RTCDataChannel, "bufferedAmountLowThreshold">): void {
    dc.bufferedAmountLowThreshold = this.lowWatermarkBytes;
  }

  recordBufferedAmount(amount: number): void {
    if (amount > this.peakBufferedBytes) {
      this.peakBufferedBytes = amount;
    }
  }

  async waitForCapacity(
    dc: Pick<
      RTCDataChannel,
      "bufferedAmount" | "readyState" | "addEventListener" | "removeEventListener"
    >,
    signal?: AbortSignal
  ): Promise<void> {
    this.recordBufferedAmount(dc.bufferedAmount);
    if (dc.bufferedAmount <= this.highWatermarkBytes) {
      return;
    }

    if (signal?.aborted) {
      throw new DOMException("Transfer aborted", "AbortError");
    }

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        dc.removeEventListener("bufferedamountlow", onLow);
        dc.removeEventListener("close", onClose);
        signal?.removeEventListener("abort", onAbort);
      };
      const onLow = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new Error("DataChannel closed while waiting for backpressure"));
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException("Transfer aborted", "AbortError"));
      };

      dc.addEventListener("bufferedamountlow", onLow);
      dc.addEventListener("close", onClose);
      signal?.addEventListener("abort", onAbort);

      // Re-check in case bufferedAmount drained before listener attached
      if (dc.bufferedAmount <= this.highWatermarkBytes) {
        cleanup();
        resolve();
      } else if (dc.readyState !== "open") {
        cleanup();
        reject(new Error("DataChannel not open"));
      }
    });
  }

  resetStats(): void {
    this.peakBufferedBytes = 0;
  }
}
