// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/components/layout/AppShell.js";
import { PairingHub } from "../src/components/pairing/PairingHub.js";
import { mapConnectionError } from "../src/hooks/useConnectionState.js";
import { useUIStore } from "../src/stores/useUIStore.js";
import {
  formatBytes,
  formatCountdown,
  formatDuration,
  getMediaTypeLabel,
} from "../src/utils/format.js";

afterEach(() => {
  cleanup();
});

describe("Phase 6 Production UI Unit Tests", () => {
  it("formats durations, byte sizes, countdowns, and media type labels accurately", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(3661)).toBe("1:01:01");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1048576)).toBe("1.0 MB");
    expect(formatCountdown(100_000, 35_000)).toBe("01:05");
    expect(getMediaTypeLabel("video/mp4")).toBe("MP4");
    expect(getMediaTypeLabel("image/jpeg")).toBe("JPG");
  });

  it("maps connection errors to actionable user-facing messages", () => {
    expect(mapConnectionError("Invalid PIN provided")?.code).toBe("INVALID_PIN");
    expect(mapConnectionError("PIN has expired")?.code).toBe("PIN_EXPIRED");
    expect(mapConnectionError("Room is full")?.code).toBe("ROOM_FULL");
    expect(mapConnectionError("Request declined by host")?.code).toBe("DECLINED");
    expect(mapConnectionError("ICE candidate failed")?.code).toBe("NETWORK_ISOLATION");
    expect(mapConnectionError("NetworkError when attempting to fetch resource")?.code).toBe("SIGNALING_UNAVAILABLE");
    expect(mapConnectionError("Failed to fetch")?.code).toBe("SIGNALING_UNAVAILABLE");
  });

  it("renders AppShell with brand mark, live status, and disconnect control when active", () => {
    const onDisconnect = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <AppShell
        phase="connected"
        isConnected={true}
        remotePeerId="peer_abc"
        onOpenSettings={onOpenSettings}
        onDisconnect={onDisconnect}
      >
        <div>Content</div>
      </AppShell>
    );

    expect(screen.getByText("FileStream")).toBeTruthy();
    expect(screen.getByText("Connected")).toBeTruthy();
    fireEvent.click(screen.getByTestId("btn-disconnect"));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("btn-open-settings"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("renders PairingHub with 4-digit PIN keycaps, Join with a code, and host approval dialog", () => {
    const onApprove = vi.fn(async () => {});
    const onDecline = vi.fn(async () => {});
    render(
      <PairingHub
        phase="approval-required"
        session={{
          roomId: "room_1",
          peerId: "host_1",
          role: "host",
          sessionToken: "tok",
          wsTicket: "ws",
          pin: "4829",
          pinExpiresAt: Date.now() + 120_000,
          qrToken: "qr_tok_123",
        }}
        pendingGuest={{ peerId: "guest_123456", joinMethod: "pin" }}
        errorInfo={null}
        onCreateRoom={async () => {}}
        onJoinWithPin={async () => {}}
        onApproveGuest={onApprove}
        onDeclineGuest={onDecline}
        onRegeneratePin={async () => {}}
        onClearError={() => {}}
        joinModalOpen={false}
        onSetJoinModalOpen={() => {}}
      />
    );

    expect(screen.getByText("Connect your devices.")).toBeTruthy();
    expect(screen.getByTestId("pairing-pin-display").textContent).toBe("4829");
    expect(screen.getByText("Another device wants to connect")).toBeTruthy();
    fireEvent.click(screen.getByTestId("btn-approve-guest"));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it("manages UI-only state in Zustand store without duplicating engine state", () => {
    const store = useUIStore.getState();
    store.setActiveTab("local");
    store.setFilter("video");
    store.setSearchQuery("clip");
    expect(useUIStore.getState().activeTab).toBe("local");
    expect(useUIStore.getState().filter).toBe("video");
    expect(useUIStore.getState().searchQuery).toBe("clip");
    store.setActiveTab("remote");
    store.setFilter("all");
    store.setSearchQuery("");
  });
});
