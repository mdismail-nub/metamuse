/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./app/**/*.{ts,tsx}','./components/**/*.{ts,tsx}','./lib/**/*.{ts,tsx}'],
  theme: { extend: {
    colors: { border: 'hsl(var(--border))', background: 'hsl(var(--background))', foreground: 'hsl(var(--foreground))', card: 'hsl(var(--card))', primary: 'hsl(var(--primary))', muted: 'hsl(var(--muted))', accent: 'hsl(var(--accent))' },
    borderRadius: { lg: '0.75rem' },
    boxShadow: { soft: '0 1px 3px rgba(0,0,0,.06), 0 8px 24px -12px rgba(0,0,0,.12)' }
  }},
  plugins: []
};
