import type { Metadata } from 'next';
import './globals.css';
import { AuthProvider } from '@/lib/auth';

export const metadata: Metadata = { title: 'MetaMuse — Your University Routine, Simplified', description: 'Upload, organize, and access university routines effortlessly.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem('metamuse-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}` }} /></head>
    <body><AuthProvider>{children}</AuthProvider></body>
  </html>;
}
