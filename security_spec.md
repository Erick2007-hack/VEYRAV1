# Security Specification — VaultGG P2P Escrow Marketplace

## 1. Data Invariants
1. **Identity & Privilege Isolation**: No user may set `rol: "superadmin"` or `verificado: true` on `usuarios/{uid}` or `perfiles_publicos/{uid}` unless authenticated as the verified SuperAdmin email (`ericsantiagoenriquezgamboa@gmail.com` with `email_verified == true`) or listed in `admins/{uid}`.
2. **Escrow Balance Integrity**: `saldoDisponible` and `saldoRetenido` on `usuarios/{uid}` can NEVER be modified directly by the owner or an unprivileged client. They may only change inside an atomic `runTransaction` paired with an `ordenes/{ordenId}` state transition (using `getAfter` / `existsAfter`) or a SuperAdmin action.
3. **PII Separation**: `usuarios/{uid}` (containing `email`, `saldoDisponible`, `saldoRetenido`) is readable only by the document owner (`uid`) or SuperAdmin. Public storefront data uses `perfiles_publicos/{uid}` without PII.
4. **Order Financial Math Integrity**: On order creation, subtotal, buyer fee, seller fee, net seller payout, and total paid are verified against `ofertas/{ofertaId}` and `configuracion/general` on the rule boundary.
5. **Terminal Order Locking & Chat Anti-Leak**: Orders in `completado` or `reembolsado` lock further status changes and block new chat messages. Chat messages reject URLs and phone numbers both on the client and in Firestore rules.
6. **Private KYC Storage**: Uploaded KYC documents in `kyc_docs/{uid}/{fileName}` are accessible only to the submitting user and the SuperAdmin.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Assigned SuperAdmin**: `{ "uid": "attacker1", "rol": "superadmin", "verificado": true, "saldoDisponible": 0 }` -> `PERMISSION_DENIED`
2. **Balance Console Tampering**: `updateDoc(doc(db, 'usuarios/attacker1'), { saldoDisponible: 50000 })` -> `PERMISSION_DENIED`
3. **Escrow Release Spoof**: `updateDoc(doc(db, 'usuarios/seller1'), { saldoRetenido: 0, saldoDisponible: 1000 })` without atomic `ingresos_admin` & completed order -> `PERMISSION_DENIED`
4. **Email Spoofing Admin**: Sign in with unverified `ericsantiagoenriquezgamboa@gmail.com` (`email_verified: false`) and attempt to write `configuracion/general` -> `PERMISSION_DENIED`
5. **Shadow Field Injection on Offer**: `{ "titulo": "Gold", ..., "isFeaturedBypass": true }` -> `PERMISSION_DENIED` (`hasOnly` rejects ghost field)
6. **Unverified Seller Publishing Offer**: Buyer with `verificado: false` attempts `addDoc(collection(db, 'ofertas'), ...)` -> `PERMISSION_DENIED`
7. **Buyer Self-Buying Offer**: Buyer creates `ordenes/{id}` with `compradorId == vendedorId` -> `PERMISSION_DENIED`
8. **Zero-Price Order Bypass**: Buyer creates `ordenes/{id}` with `totalPagadoUSD: 0.01` for a `$50` offer -> `PERMISSION_DENIED`
9. **State Shortcutting (Skip Delivery)**: Seller updates `ordenes/{id}` directly from `pagado_retenido` to `completado` -> `PERMISSION_DENIED`
10. **PII Blanket Read Scrape**: Authenticated user runs `getDocs(collection(db, 'usuarios'))` -> `PERMISSION_DENIED`
11. **Chat Off-Platform Leak**: Buyer posts `"Escribeme al https://wa.me/573001234567"` into `ordenes/{id}/mensajes` -> `PERMISSION_DENIED`
12. **Resource Poisoning / Oversized ID**: Write to `/ofertas/${'a'.repeat(300)}` -> `PERMISSION_DENIED`
