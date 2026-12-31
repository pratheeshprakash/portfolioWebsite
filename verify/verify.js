(() => {
  "use strict";

  const VERIFICATION_ID_RE = /^[a-z0-9]{16,64}$/;
  const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
  const FETCH_TIMEOUT_MS = 5000;
  const INTEGRITY_LIMIT_NOTICE =
    "This check verifies file integrity only. It does not certify claims or independently authenticate this website.";

  const idInput = document.getElementById("verification-id");
  const fileInput = document.getElementById("pdf-file");
  const verifyBtn = document.getElementById("verify-button");
  const resultBox = document.getElementById("result-box");
  const resultTitle = document.getElementById("result-title");
  const resultDetail = document.getElementById("result-detail");
  const resultLimit = document.getElementById("result-limit");

  if (!idInput || !fileInput || !verifyBtn || !resultBox || !resultTitle || !resultDetail || !resultLimit) {
    return;
  }

  function readMeta(name) {
    const el = document.querySelector(`meta[name="${name}"]`);
    return el ? (el.getAttribute("content") || "").trim() : "";
  }

  function showResult(state, title, detail, includeIntegrityNotice) {
    resultBox.setAttribute("data-visible", "true");
    resultBox.setAttribute("data-state", state);
    resultTitle.textContent = title;
    resultDetail.textContent = detail;
    resultLimit.textContent = includeIntegrityNotice ? INTEGRITY_LIMIT_NOTICE : "";
  }

  async function computeLocalSha256Hex(file) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("WEB_CRYPTO_UNAVAILABLE");
    }
    const bytes = await file.arrayBuffer();
    const digestBuffer = await window.crypto.subtle.digest("SHA-256", bytes);
    const digestBytes = new Uint8Array(digestBuffer);
    let hex = "";
    for (let i = 0; i < digestBytes.length; i += 1) {
      hex += digestBytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  async function fetchExpectedRecord(verificationId) {
    const endpointBase = readMeta("career-hub-verify-endpoint").replace(/\/+$/, "");
    const anonKey = readMeta("career-hub-verify-key");
    if (!endpointBase || !anonKey) {
      return { outcome: "unavailable" };
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await window.fetch(
        `${endpointBase}/rest/v1/rpc/lookup_cv_verification`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
          },
          // Exact-ID lookup ONLY: never transmit file bytes, filename, or local digest.
          body: JSON.stringify({ p_verification_id: verificationId }),
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        return { outcome: "unavailable" };
      }

      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        return { outcome: "not_found" };
      }

      const row = rows[0];
      if (!row || typeof row !== "object") {
        return { outcome: "unavailable" };
      }

      if (row.status === "withdrawn") {
        return { outcome: "withdrawn" };
      }

      if (row.status === "active" && typeof row.sha256_hex === "string" && SHA256_HEX_RE.test(row.sha256_hex)) {
        return { outcome: "active", expectedSha256: row.sha256_hex };
      }

      return { outcome: "unavailable" };
    } catch {
      return { outcome: "unavailable" };
    } finally {
      window.clearTimeout(timer);
    }
  }

  // Pre-fill verification ID from ?id=<opaque-id> query string when opened from a PDF link.
  const params = new URLSearchParams(window.location.search);
  const initialId = (params.get("id") || "").trim().toLowerCase();
  if (initialId) {
    idInput.value = initialId;
  }

  verifyBtn.addEventListener("click", async () => {
    const verificationId = idInput.value.trim().toLowerCase();
    if (!VERIFICATION_ID_RE.test(verificationId)) {
      showResult(
        "not_found",
        "Not Found — Invalid verification ID",
        "Enter the opaque verification ID from the document link.",
        false,
      );
      return;
    }

    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      showResult(
        "unavailable",
        "Select a local PDF file",
        "Choose the PDF file on your device before running local verification.",
        false,
      );
      return;
    }

    verifyBtn.disabled = true;
    try {
      const [localDigest, cloudRecord] = await Promise.all([
        computeLocalSha256Hex(file),
        fetchExpectedRecord(verificationId),
      ]);

      if (cloudRecord.outcome === "unavailable") {
        showResult(
          "unavailable",
          "Unavailable — Verification service offline",
          "The verification lookup could not be reached right now. Your local file was not uploaded.",
          false,
        );
        return;
      }

      if (cloudRecord.outcome === "not_found") {
        showResult(
          "not_found",
          "Not Found — Unknown verification ID",
          "No active or withdrawn record matches this verification ID.",
          false,
        );
        return;
      }

      if (cloudRecord.outcome === "withdrawn") {
        showResult(
          "withdrawn",
          "Withdrawn — Document verification invalidated",
          "This verification ID has been withdrawn by the owner and is no longer active.",
          false,
        );
        return;
      }

      if (localDigest === cloudRecord.expectedSha256) {
        showResult(
          "match",
          "Verified — Exact Match",
          "This local PDF matches the exact bytes approved for this verification ID.",
          true,
        );
      } else {
        showResult(
          "mismatch",
          "Mismatch — File Altered",
          "The selected file does not match the approved document bytes for this verification ID.",
          true,
        );
      }
    } catch {
      showResult(
        "unavailable",
        "Unavailable — Browser Web Crypto error",
        "Local SHA-256 verification could not run in this browser context.",
        false,
      );
    } finally {
      verifyBtn.disabled = false;
    }
  });
})();
