import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { adminAuth, adminGoogleProvider } from './adminFirebase';
import { verifyAdminAccount } from './adminService';

interface AdminAuthContextValue {
  authReady: boolean;
  adminUser: User | null;
  isAuthorized: boolean;
  authBusy: boolean;
  authError: string;
  signInAsOwner: () => Promise<void>;
  signOutOwner: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(adminAuth, async (nextUser) => {
      if (!nextUser) {
        setAdminUser(null);
        setIsAuthorized(false);
        setAuthReady(true);
        return;
      }

      try {
        const allowed = await verifyAdminAccount(nextUser);
        if (!allowed) {
          // Immediately terminate unauthorized sessions so non-owners stay signed out.
          setIsAuthorized(false);
          setAdminUser(null);
          setAuthError('Access denied. This account is not authorized to enter this portal.');
          await signOut(adminAuth);
        } else {
          setAdminUser(nextUser);
          setIsAuthorized(true);
          setAuthError('');
        }
      } catch {
        setIsAuthorized(false);
        setAdminUser(null);
        setAuthError('Unable to verify administrator credentials.');
        try {
          await signOut(adminAuth);
        } catch {
          // Ignore sign-out cleanup error
        }
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  const signInAsOwner = useCallback(async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      await signInWithPopup(adminAuth, adminGoogleProvider);
    } catch {
      setAuthError('Authentication could not be completed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutOwner = useCallback(async () => {
    setAuthBusy(true);
    setAuthError('');
    try {
      await signOut(adminAuth);
      setIsAuthorized(false);
      setAdminUser(null);
    } catch {
      setAuthError('Unable to sign out.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  return (
    <AdminAuthContext.Provider
      value={{
        authReady,
        adminUser,
        isAuthorized,
        authBusy,
        authError,
        signInAsOwner,
        signOutOwner,
      }}
    >
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used within AdminAuthProvider');
  }
  return ctx;
}
