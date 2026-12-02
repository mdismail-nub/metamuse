'use client';
import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { Profile, Role } from './types';
import { loadDB, saveDB } from './store';

interface AuthCtx { user: Profile | null; login: (p: Profile) => void; logout: () => void; updateProfile: (p: Partial<Profile>) => void; }
const Ctx = createContext<AuthCtx>({ user: null, login: ()=>{}, logout: ()=>{}, updateProfile: ()=>{} });
const KEY = 'metamuse_user_v1';
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  useEffect(() => { try { const raw = localStorage.getItem(KEY); if (raw) setUser(JSON.parse(raw)); } catch {} }, []);
  const login = (p: Profile) => { setUser(p); localStorage.setItem(KEY, JSON.stringify(p)); const db = loadDB(); if (!db.profiles.find(x=>x.email===p.email)) { db.profiles.push(p); saveDB(db); } };
  const logout = () => { setUser(null); localStorage.removeItem(KEY); import('@/lib/firebase').then(async ({ getAuthInstance }) => { const a = getAuthInstance(); if (a) { const { signOut } = await import('firebase/auth'); signOut(a).catch(() => {}); } }).catch(() => {}); };
  const updateProfile = (patch: Partial<Profile>) => { if (!user) return; const next = { ...user, ...patch }; setUser(next); localStorage.setItem(KEY, JSON.stringify(next)); };
  return <Ctx.Provider value={{ user, login, logout, updateProfile }}>{children}</Ctx.Provider>;
}
export function useAuth() { return useContext(Ctx); }
export function demoLogin(role: Role, name: string, email: string): Profile {
  return { id: `demo-${role}-${Date.now()}`, full_name: name || (role==='admin'?'Administrator':role==='teacher'?'Teacher':'Student'), email, role };
}
