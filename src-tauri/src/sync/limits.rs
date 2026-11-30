//! Bandwidth limits and `FLOOD_WAIT` backoff.
//!
//! Two laws, both from the plan (PLAN §4 item 3, R1):
//!
//! 1. **Token bucket.** Transfers draw from a bucket refilled at a configured
//!    bytes/second rate. A transfer that would exceed the bucket waits instead
//!    of bursting — the bucket is the only thing standing between a bulk sync
//!    and a throttled account.
//! 2. **`FLOOD_WAIT` is law.** When Telegram answers `FLOOD_WAIT_<n>`, the
//!    engine surfaces the wait and does not retry hot. [`FloodWaitGate`]
//!    refuses any attempt until the wait has elapsed; [`parse_flood_wait`]
//!    reads the seconds off the error text the way the web engine does
//!    (`src/lib/storageChannel.ts`: `FLOOD_WAIT` + digits after the prefix).

use std::time::{Duration, Instant};

/// Parse `FLOOD_WAIT_<seconds>` (or `FLOOD_WAIT <seconds>`) out of an error
/// string. Returns `None` when this is not a flood wait.
pub fn parse_flood_wait(text: &str) -> Option<u64> {
    // Telegram (and mtcute) report it as `FLOOD_WAIT_30`; the web engine
    // also accepts the space form, so we do too.
    for prefix in ["FLOOD_WAIT_", "FLOOD_WAIT "] {
        if let Some(rest) = text.strip_prefix(prefix) {
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if !digits.is_empty() {
                return digits.parse().ok();
            }
        }
    }
    // Also catch it mid-string ("RPC call failed: FLOOD_WAIT_120").
    if let Some(idx) = text.find("FLOOD_WAIT_") {
        let rest = &text[idx + "FLOOD_WAIT_".len()..];
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return digits.parse().ok();
        }
    }
    None
}

/// A gate that stays shut for the whole `FLOOD_WAIT` window.
///
/// The engine asks [`FloodWaitGate::can_proceed`] before every transfer
/// attempt. There is no "retry anyway" path: while the gate is shut the
/// queue reports the remaining wait in `sync_status` and the JS bridge
/// shows it honestly instead of spinning.
#[derive(Debug, Clone, Default)]
pub struct FloodWaitGate {
    until: Option<Instant>,
    /// Longest single wait ever registered (diagnostics, surfaced in status).
    pub longest_wait_secs: u64,
    /// How many flood waits have been registered since engine start.
    pub count: u64,
}

impl FloodWaitGate {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register a flood wait of `seconds` from `now`. A new wait never
    /// shortens an existing one — the later deadline wins.
    pub fn register(&mut self, seconds: u64, now: Instant) {
        let until = now + Duration::from_secs(seconds);
        self.until = Some(match self.until {
            Some(prev) => prev.max(until),
            None => until,
        });
        self.longest_wait_secs = self.longest_wait_secs.max(seconds);
        self.count += 1;
    }

    /// Seconds remaining from `now`, or 0 when the gate is open.
    pub fn remaining_secs(&self, now: Instant) -> u64 {
        match self.until {
            Some(until) if until > now => until.duration_since(now).as_secs(),
            _ => 0,
        }
    }

    /// True only when no wait is outstanding.
    pub fn can_proceed(&self, now: Instant) -> bool {
        self.remaining_secs(now) == 0
    }
}

/// Capped exponential backoff for *transient, non-flood* failures
/// (dropped connection, 5xx from the share Worker, …).
/// Attempt 0 → 5 s, 1 → 10 s, 2 → 20 s … capped at 1 hour.
/// Flood waits never go through here — they go through the gate above.
pub fn backoff_delay_secs(attempt: u32) -> u64 {
    const BASE_SECS: u64 = 5;
    const CAP_SECS: u64 = 3600;
    BASE_SECS.saturating_mul(2u64.saturating_pow(attempt)).min(CAP_SECS)
}

/// Token bucket: `capacity_bytes` burst, refilled at `refill_bytes_per_sec`.
///
/// Time is injected (`now: Instant`) so the behaviour is unit-testable
/// without sleeping on the real clock.
#[derive(Debug, Clone)]
pub struct TokenBucket {
    capacity_bytes: f64,
    refill_bytes_per_sec: f64,
    available: f64,
    last: Instant,
}

impl TokenBucket {
    /// `refill_bytes_per_sec = 0` means "no limit" (bucket always full).
    /// That is the v1 default: limits are opt-in via `sync_set_bandwidth_limit`
    /// (not yet wired to a command — see the Track C report).
    pub fn new(capacity_bytes: u64, refill_bytes_per_sec: u64, now: Instant) -> Self {
        Self {
            capacity_bytes: capacity_bytes as f64,
            refill_bytes_per_sec: refill_bytes_per_sec as f64,
            available: capacity_bytes as f64,
            last: now,
        }
    }

    pub fn unlimited(now: Instant) -> Self {
        Self { capacity_bytes: f64::INFINITY, refill_bytes_per_sec: f64::INFINITY, available: f64::INFINITY, last: now }
    }

    pub fn is_limited(&self) -> bool {
        self.refill_bytes_per_sec.is_finite()
    }

    fn refill(&mut self, now: Instant) {
        if now > self.last {
            let elapsed = now.duration_since(self.last).as_secs_f64();
            self.available =
                (self.available + elapsed * self.refill_bytes_per_sec).min(self.capacity_bytes);
            self.last = now;
        }
    }

    /// Take `bytes` if the bucket holds them. Returns false (and takes
    /// nothing) when it does not — the caller waits instead of bursting.
    pub fn try_take(&mut self, bytes: u64, now: Instant) -> bool {
        if !self.is_limited() {
            return true;
        }
        self.refill(now);
        if self.available >= bytes as f64 {
            self.available -= bytes as f64;
            true
        } else {
            false
        }
    }

    /// How long to wait before `bytes` can be taken (0 when it can now).
    /// The caller sleeps this long; it never takes bytes it does not have.
    pub fn wait_ms(&mut self, bytes: u64, now: Instant) -> u64 {
        if !self.is_limited() {
            return 0;
        }
        self.refill(now);
        if self.available >= bytes as f64 {
            return 0;
        }
        let deficit = bytes as f64 - self.available;
        ((deficit / self.refill_bytes_per_sec) * 1000.0).ceil() as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_flood_wait_underscore_form() {
        assert_eq!(parse_flood_wait("FLOOD_WAIT_30"), Some(30));
        assert_eq!(parse_flood_wait("FLOOD_WAIT_0"), Some(0));
    }

    #[test]
    fn parse_flood_wait_space_and_mid_string_forms() {
        assert_eq!(parse_flood_wait("FLOOD_WAIT 120"), Some(120));
        assert_eq!(parse_flood_wait("RPC call failed: FLOOD_WAIT_120"), Some(120));
    }

    #[test]
    fn parse_flood_wait_rejects_non_flood_errors() {
        assert_eq!(parse_flood_wait("AUTH_KEY_UNREGISTERED"), None);
        assert_eq!(parse_flood_wait("FLOOD_WAIT"), None);
        assert_eq!(parse_flood_wait(""), None);
    }

    #[test]
    fn flood_gate_blocks_until_the_wait_elapses() {
        let start = Instant::now();
        let mut gate = FloodWaitGate::new();
        assert!(gate.can_proceed(start));
        gate.register(60, start);
        assert!(!gate.can_proceed(start));
        assert_eq!(gate.remaining_secs(start), 60);
        // 59 s in: still shut. 61 s in: open.
        assert!(!gate.can_proceed(start + Duration::from_secs(59)));
        assert!(gate.can_proceed(start + Duration::from_secs(61)));
        assert_eq!(gate.remaining_secs(start + Duration::from_secs(61)), 0);
    }

    #[test]
    fn flood_gate_never_shortens_an_existing_wait() {
        let start = Instant::now();
        let mut gate = FloodWaitGate::new();
        gate.register(120, start);
        gate.register(30, start + Duration::from_secs(10));
        // The 120 s wait from `start` still governs: 110 s remain at +10 s.
        assert_eq!(gate.remaining_secs(start + Duration::from_secs(10)), 110);
        assert_eq!(gate.longest_wait_secs, 120);
        assert_eq!(gate.count, 2);
    }

    #[test]
    fn backoff_grows_then_caps() {
        assert_eq!(backoff_delay_secs(0), 5);
        assert_eq!(backoff_delay_secs(1), 10);
        assert_eq!(backoff_delay_secs(2), 20);
        assert_eq!(backoff_delay_secs(20), 3600);
    }

    #[test]
    fn token_bucket_burst_then_refill() {
        let start = Instant::now();
        // 1 MiB burst, 512 KiB/s refill.
        let mut bucket = TokenBucket::new(1024 * 1024, 512 * 1024, start);
        assert!(bucket.try_take(1024 * 1024, start));
        // Empty: a 512 KiB part cannot be taken yet.
        assert!(!bucket.try_take(512 * 1024, start));
        assert_eq!(bucket.wait_ms(512 * 1024, start), 1000);
        // One second later the refill has covered exactly one part.
        let later = start + Duration::from_secs(1);
        assert!(bucket.try_take(512 * 1024, later));
        assert!(!bucket.try_take(512 * 1024, later));
    }

    #[test]
    fn token_bucket_unlimited_never_blocks() {
        let start = Instant::now();
        let mut bucket = TokenBucket::unlimited(start);
        assert!(bucket.try_take(u64::MAX / 2, start));
        assert_eq!(bucket.wait_ms(u64::MAX / 2, start), 0);
    }
}
