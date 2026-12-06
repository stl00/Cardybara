#!/usr/bin/env python3
"""Record what the Capital One US pages name for protections (#954), checked 2026-12-06.

Documentation only: no rule is added, so the script writes nothing. Source: signed-out WebFetch on 2026-12-06 of the
issuer pages below. Fragments are WebFetch summaries, not saved copies; no Guide to Benefits was read.
Page read, names no protection (only $0 fraud liability, card lock, alerts or a Visa Signature concierge line, none of which
  has a COVERAGE_TYPES entry): Quicksilver Secured (/quicksilver-secured/), Platinum Secured (/platinum-secured/),
  T-Mobile Visa (/t-mobile/), Kohl's Rewards (/kohls/), Bass Pro Shops and Cabela's CLUB Business (/club-business/).
  NO_PROTECTION_RECORD entries rewritten to "page read 2026-12-06 in #954: names no protection".
Not settled, stay `never read for protections`:
  Quicksilver Rewards for Good Credit: page fetch truncated again.
  Savor / Quicksilver Rewards for Students, REI Co-op, BJ's One, BJ's One+, Key Rewards, Pottery Barn, Williams Sonoma,
  West Elm, Cabela's CLUB, Bass Pro Shops CLUB: only the /credit-cards/compare/ listing was read (no benefits shown);
  dedicated URLs tried for REI, BJ's and Bass Pro Shops CLUB returned 404; the others have no known public product URL.
Not recorded: the Visa Signature "concierge, emergency and travel assistance" line on Kohl's names no insured benefit.
"""
print('no rules added; see docstring')
