import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { BOOTSTRAPPED_ADMIN_EMAIL, type UserProfile } from '../types/tv';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isAdmin: boolean;
  isBootstrappedOwner: boolean;
  signInWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (displayName: string, email: string, password: string) => Promise<void>;
  sendVerification: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAuthRole: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  // Deduplicate concurrent profile syncs triggered by onAuthStateChanged + signIn*
  const syncInFlightRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);

  const isBootstrappedOwner = Boolean(
    user?.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() && user?.emailVerified,
  );

  const performSyncUserAndRole = useCallback(async (firebaseUser: User) => {
    // Ensure a valid Firebase Auth ID token is ready before issuing Firestore requests
    let emailVerified = firebaseUser.emailVerified;
    let tokenEmail = firebaseUser.email || '';
    try {
      const tokenResult = await firebaseUser.getIdTokenResult();
      if (typeof tokenResult.claims.email_verified === 'boolean') {
        emailVerified = tokenResult.claims.email_verified;
      }
      if (typeof tokenResult.claims.email === 'string' && tokenResult.claims.email) {
        tokenEmail = tokenResult.claims.email;
      }
    } catch {
      // Proceed with user object values if token result fetch fails transiently
    }

    const ownerMatch =
      tokenEmail.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() && emailVerified;

    let adminFound = ownerMatch;
    if (!adminFound && emailVerified) {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
        adminFound = adminSnap.exists();
      } catch {
        adminFound = false;
      }
    }

    setIsAdmin(adminFound);

    const userRef = doc(db, 'users', firebaseUser.uid);
    const safeEmail = (tokenEmail || firebaseUser.email || `${firebaseUser.uid}@unknown.local`).slice(0, 254);
    const safePhoto =
      firebaseUser.photoURL && /^https?:\/\//i.test(firebaseUser.photoURL)
        ? firebaseUser.photoURL.slice(0, 512)
        : '';
    const displayName = (
      firebaseUser.displayName ||
      safeEmail.split('@')[0] ||
      'Viewer'
    ).slice(0, 120);

    try {
      const snap = await getDoc(userRef);

      if (!snap.exists()) {
        const newProfile: UserProfile = {
          uid: firebaseUser.uid,
          email: safeEmail,
          displayName,
          ...(safePhoto ? { photoUrl: safePhoto } : {}),
          role: ownerMatch ? 'admin' : 'user',
          status: 'active',
          emailVerified,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        try {
          await setDoc(userRef, newProfile);
          setProfile(newProfile);
        } catch (createErr) {
          // If a concurrent session just created the doc, fall back to a targeted update
          const recheck = await getDoc(userRef).catch(() => null);
          if (recheck && recheck.exists()) {
            const existingData = recheck.data() as UserProfile;
            setProfile({ ...existingData, emailVerified });
            if (existingData.emailVerified !== emailVerified) {
              await updateDoc(userRef, {
                emailVerified,
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          } else {
            throw createErr;
          }
        }
      } else {
        const existingData = snap.data() as UserProfile;
        setProfile({
          ...existingData,
          emailVerified,
        });
        if (existingData.emailVerified !== emailVerified) {
          await updateDoc(userRef, {
            emailVerified,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      // Ensure bootstrapped owner has an admins doc for visibility in admin roster
      if (ownerMatch) {
        const adminRef = doc(db, 'admins', firebaseUser.uid);
        const adminSnap = await getDoc(adminRef).catch(() => null);
        if (adminSnap && !adminSnap.exists()) {
          await setDoc(adminRef, {
            uid: firebaseUser.uid,
            email: safeEmail,
            displayName,
            level: 'super_admin',
            createdBy: 'bootstrap',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
    } catch (error) {
      // Do not crash public app if profile sync encounters a permission/network error
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Profile sync failed for users/${firebaseUser.uid}: ${detail}`);
    }
  }, []);

  const syncUserAndRole = useCallback(
    async (firebaseUser: User | null) => {
      if (!firebaseUser) {
        syncInFlightRef.current = null;
        setProfile(null);
        setIsAdmin(false);
        return;
      }

      if (syncInFlightRef.current && syncInFlightRef.current.uid === firebaseUser.uid) {
        return syncInFlightRef.current.promise;
      }

      const promise = performSyncUserAndRole(firebaseUser).finally(() => {
        if (syncInFlightRef.current?.uid === firebaseUser.uid) {
          syncInFlightRef.current = null;
        }
      });

      syncInFlightRef.current = { uid: firebaseUser.uid, promise };
      return promise;
    },
    [performSyncUserAndRole],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      void syncUserAndRole(firebaseUser).finally(() => {
        setAuthReady(true);
      });
    });
    return unsubscribe;
  }, [syncUserAndRole]);

  const signInWithGoogle = async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    await syncUserAndRole(credential.user);
  };

  const loginWithEmail = async (email: string, password: string) => {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    await syncUserAndRole(credential.user);
  };

  const registerWithEmail = async (displayName: string, email: string, password: string) => {
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const trimmedName = displayName.trim().slice(0, 120) || email.split('@')[0];
    await updateProfile(credential.user, { displayName: trimmedName });
    await sendEmailVerification(credential.user).catch(() => {});
    await syncUserAndRole(credential.user);
  };

  const sendVerification = async () => {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    await sendEmailVerification(auth.currentUser);
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.email) {
      throw new Error('Password change requires an email/password account.');
    }
    const cred = EmailAuthProvider.credential(currentUser.email, currentPassword);
    await reauthenticateWithCredential(currentUser, cred);
    await updatePassword(currentUser, newPassword);
  };

  const updateDisplayName = async (displayName: string) => {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error('Please sign in first.');
    const clean = displayName.trim().slice(0, 120);
    if (!clean) throw new Error('Display name cannot be empty.');
    await updateProfile(currentUser, { displayName: clean });
    try {
      await updateDoc(doc(db, 'users', currentUser.uid), {
        displayName: clean,
        updatedAt: serverTimestamp(),
      });
      setProfile((prev) => (prev ? { ...prev, displayName: clean } : prev));
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${currentUser.uid}`);
    }
  };

  const logout = async () => {
    await signOut(auth);
    syncInFlightRef.current = null;
    setProfile(null);
    setIsAdmin(false);
  };

  const refreshAuthRole = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setUser(auth.currentUser);
    syncInFlightRef.current = null;
    await syncUserAndRole(auth.currentUser);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        isAdmin,
        isBootstrappedOwner,
        signInWithGoogle,
        loginWithEmail,
        registerWithEmail,
        sendVerification,
        resetPassword,
        changePassword,
        updateDisplayName,
        logout,
        refreshAuthRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
