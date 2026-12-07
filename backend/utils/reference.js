// backend/utils/reference.js
// Creates the unique reference for each payment attempt.
// Paystack allows only letters, numbers, "-", "." and "=" in a reference, and it must be unique.
// Format: PB-<time in base 36>-<12 random hex characters>, for example PB-MIX1ABC2-9F3A1C7D2E45

import crypto from 'node:crypto';

export function generateReference() {
  const time = Date.now().toString(36).toUpperCase();                 // when (makes references roughly sortable)
  const random = crypto.randomBytes(6).toString('hex').toUpperCase(); // unpredictable part (cryptographically random)
  return `PB-${time}-${random}`;
}