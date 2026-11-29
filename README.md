# KBMS: Cara Orang Lama (Phase 1)

Sistem order & fulfilment untuk model **A–B–C**:

- **A (brand owner)**: back office di `/a`. Approve order, pilih supplier, billing, kutip bayaran, bayar supplier.
- **B (kilang/supplier)**: portal di `/b`. Update stok ikut batch/expiry, terima PO, pos guna courier, tengok bayaran.
- **C (retailer)**: portal di `/c`. Order (outright/consignment), track parcel, confirm terima, invoice, upload bukti bayar, lapor jualan consignment.

C tak pernah nampak B. Peraturan ni dikuatkuasakan dalam database (row-level security), bukan cuma pada screen.

Stack: Next.js 16 (App Router, server actions) + Supabase (Postgres, Auth, Storage). Semua workflow (approve, ship, receive, invoice, bayar) jalan melalui function Postgres yang atomic dan idempotent.

---

## Setup (dalam akaun CLIENT, bukan akaun developer)

1. **Client buka akaun dan project Supabase sendiri** (region Singapore). Selepas itu client invite developer sebagai member.
2. **Run migrations** ikut turutan. Pilih salah satu cara:
   - SQL Editor: paste `supabase/migrations/20261129000001_kbms_core.sql`, run, kemudian `…000002_portal_policies_and_storage.sql`.
   - CLI: `supabase link --project-ref <ref>` → `supabase db push`
3. **Buat user owner**: Dashboard → Authentication → Users → *Add user* (email + password, tick auto-confirm).
4. **Seed**: buka `supabase/seed.sql`, tukar email owner, kemudian run dalam SQL Editor.
5. **Matikan sign-up awam**: Authentication → Providers → Email → *disable "Allow new users to sign up"*. User hanya dibuat dari Setup.
6. **Env**: copy `.env.example` → `.env.local` dan isi URL, anon key, service role key dan nama brand.
7. **Deploy**: client buka akaun Vercel sendiri, import repo client, kemudian masukkan env vars yang sama.
8. Login sebagai owner dan buka **Setup**:
   1. Tambah supplier, retailer dan produk.
   2. Set kos supplier dan harga retailer.
   3. Buat user untuk staff, B dan C.

> `SUPABASE_SERVICE_ROLE_KEY` hanya digunakan di server untuk create user. Jangan sekali-kali expose key ni ke browser.

## Dev local

```bash
npm install
cp .env.example .env.local   # isi dengan project Supabase dev/UAT client
npm run dev
```

## Struktur

```
app/a/…          Back office A (overview, orders, stock, billing, supplier payments, setup)
app/b/…          Portal supplier
app/c/…          Portal retailer
app/doc/…        Dokumen berjenama A untuk print/PDF (PO, DO, invoice, payment advice)
app/evidence     Buka fail bukti (signed URL, ikut RLS storage)
app/account      Tukar password
lib/             Session/role, Supabase clients, helpers
supabase/        Migrations + seed
tests/sql        56 test SQL (business rules + white-label)
tests/api        131 semakan API end-to-end (query & RPC sebenar yang app guna)
```

## Peraturan utama (dalam database)

- Harga order diambil dari price list C, bukan dari input client.
- Approve order akan check stok B (available-to-promise) dan credit limit C. Owner boleh override credit limit.
- Maker-checker: orang yang key in order tak boleh approve order yang sama. Begitu juga untuk payment voucher.
- B tak boleh ship lebih dari yang di-order, atau ship batch yang expired/recalled.
- Bila C confirm terima: barang OK masuk stok C, yang rosak/hilang ditahan dan tak dibayar kepada B.
- Outright: invoice dikeluarkan ikut kuantiti OK. Consignment: invoice hanya selepas jualan disahkan (stok diambil ikut FEFO).
- B dibayar selepas four-way match (PO / DO / receipt C / invoice B). Duplicate dan overpayment di-block.
- Stok tak boleh negatif. Ledger stok immutable. Setiap posting unik (retry tak menyebabkan duplicate).
- Sistem tak pindah duit. Bank transfer dibuat secara manual, kemudian direkod beserta slip.

## Test

```bash
# SQL (perlukan Postgres kosong)
psql -d scratch -f tests/sql/000_local_auth_stub.sql -f supabase/migrations/20261129000001_kbms_core.sql -f tests/sql/010_kbms_uat.sql

# API end-to-end (perlukan Postgres + PostgREST, sama seperti Supabase)
bash tests/api/reset-local-db.sh && node tests/api/e2e.mjs <JWT_SECRET>
```

Kedua-dua test ni dah lulus. **Belum ditest:** login sebenar melalui Supabase Auth, upload fail ke Storage, dan rupa sebenar setiap page dalam browser. Semua ni kena test dalam project UAT client.

## Belum ada (next steps)

- [ ] Notifikasi: table `event_jobs` dah terisi untuk setiap event. Kena tulis worker (Supabase Edge Function + cron) untuk hantar email/WhatsApp.
- [ ] PDF disimpan dalam Storage. Buat masa ni dokumen dicetak melalui browser ("Print / Save PDF").
- [ ] MFA (TOTP) untuk owner/admin/finance. Flag `mfa_required` dah ada dalam `profiles`.
- [ ] Reset password melalui email (perlukan SMTP client).
- [ ] Auto-confirm receipt selepas X hari (setting `auto_confirm_receipt_days`).
- [ ] Resolusi barang rosak/hilang (claim, ganti, credit note): Phase 2.
- [ ] Trade offer/FOC, replenishment, dashboard penuh: Phase 2+.
- [ ] Pagination untuk senarai panjang. UI Bahasa Melayu untuk portal retailer kalau client mahu.
