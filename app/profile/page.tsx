'use client';
import { useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card, Input, Label } from '@/components/ui';
import { useAuth } from '@/lib/auth';
export default function ProfilePage() {
  return <Shell><RequireAuth><ProfileInner /></RequireAuth></Shell>;
}
function ProfileInner() {
  const { user, updateProfile } = useAuth();
  const [name, setName] = useState(user?.full_name || '');
  const [saved, setSaved] = useState(false);
  if (!user) return null;
  return <div className="max-w-xl space-y-6"><h1 className="text-2xl font-bold">Profile</h1>
    <Card className="space-y-4 p-5">
      <div><Label>Full name</Label><Input value={name} onChange={e=>setName(e.target.value)} /></div>
      <div><Label>Email</Label><Input value={user.email} disabled /></div>
      <div><Label>Role</Label><Input value={user.role} disabled /></div>
      {saved && <p className="text-sm text-emerald-600">Profile updated.</p>}
      <Button onClick={()=>{updateProfile({full_name:name}); setSaved(true);}}>Save changes</Button>
    </Card>
  </div>;
}
