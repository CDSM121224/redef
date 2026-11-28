# ISROUTE — Barangay Admin System: Setup & Deployment Guide

## Overview

This guide covers the one-time setup steps required to activate the Barangay-Based Admin Management System.

---

## 1. Promote Your Existing Account to Super Admin

> **This is required before anything else works.**

Your existing admin account needs `role: "super_admin"` in Firestore.

### Option A — Firebase Console (fastest)

1. Go to [Firebase Console](https://console.firebase.google.com) → your project → **Firestore Database**
2. Open the `admins` collection
3. Find the document for your existing admin account (the doc ID is their Firebase Auth UID)
4. Add/update these fields:
   ```
   role     → "super_admin"   (string)
   isActive → true            (boolean)
   ```

### Option B — Script

1. Download a **Service Account Key**:
   - Firebase Console → Project Settings → Service Accounts → **Generate new private key**
   - Save as `functions/service-account-key.json`

2. Edit `functions/setup-super-admin.js`:
   ```js
   const SUPER_ADMIN_EMAIL = 'your-email@example.com'; // ← change this
   ```

3. Run:
   ```bash
   cd functions
   node setup-super-admin.js
   ```

---

## 2. Deploy Firestore Security Rules & Indexes

```bash
# From the project root (c:\Users\manuz\Desktop\isroute)
firebase deploy --only firestore:rules,firestore:indexes
```

> If `firebase` is not installed: `npm install -g firebase-tools` then `firebase login`

---

## 3. Migrate Existing Incident Barangay Data (optional but recommended)

Existing incident records in Firestore may not have a `barangay` field. Without it, Barangay Admins will see 0 incidents even if records exist.

1. Place `service-account-key.json` in `functions/`
2. Preview changes first (dry run):
   ```bash
   # In functions/migrate-incident-barangay.js, set:
   # const DRY_RUN = true;
   node functions/migrate-incident-barangay.js
   ```
3. When satisfied, set `DRY_RUN = false` and run again to commit.

---

## 4. Create Barangay Admin Accounts

1. Log in to the ISROUTE Admin Web with your Super Admin account
2. Click **Barangay Admins** in the sidebar
3. Click **Add New Admin**
4. Fill in: Full Name, Email, Password, Barangay
5. Send the credentials to the barangay admin

---

## 5. Create Firestore Composite Indexes (if not deploying via CLI)

If you see errors like *"The query requires an index"* in the browser console:

1. Click the link in the error message to auto-create the index in Firebase Console, **OR**
2. Run `firebase deploy --only firestore:indexes` to deploy all indexes from `firestore.indexes.json`

---

## 6. Role Reference

| Role | Value in Firestore | Access |
|------|--------------------|--------|
| Super Admin | `super_admin` | Full access to all 61 barangays |
| Barangay Admin | `brgy` | Only their assigned barangay |
| Tanod | `tanod` | Mobile app only |

---

## 7. Quick Troubleshooting

| Problem | Fix |
|---------|-----|
| Login fails with "Account deactivated" | Go to Barangay Admins page → toggle account Active |
| Barangay Admin sees 0 incidents | Run the migration script (Step 3) |
| "Missing index" console error | Deploy indexes or click the error URL |
| Super Admin sees "Barangay Admin" badge | Update Firestore doc to `role: "super_admin"` |
| Cannot access `/brgy-admins` page | Your account is not `super_admin` role |

---

## File Map

```
isroute/
├── firestore.rules              ← Updated security rules (deploy this)
├── firestore.indexes.json       ← Composite indexes (deploy this)
├── firebase.json                ← Updated to reference indexes file
└── functions/
    ├── setup-super-admin.js     ← One-time: promote account to super_admin
    └── migrate-incident-barangay.js  ← One-time: backfill barangay field

isroute-adminweb/frontend/src/
├── context/AuthContext.js       ← Role + barangay context
├── components/PrivateRoute.js   ← RBAC route guards
├── components/Sidebar.js        ← Role-aware navigation
├── components/TopBar.js         ← Role-filtered notifications
├── data/barangays.js            ← 61 official barangays list
├── services/apiService.js       ← Barangay-filtered queries + brgy admin CRUD
├── services/activityLogger.js   ← Logs with barangay field
├── pages/ManageBarangayAdminsPage.js  ← Super Admin CRUD UI
├── pages/DashboardPage.js       ← Barangay-filtered stats
├── pages/CrimeManagementPage.js ← Barangay-filtered incidents
├── pages/MapViewPage.js         ← Barangay-filtered map
└── pages/ActivityLogsPage.js    ← Barangay-filtered logs + Barangay column
```

