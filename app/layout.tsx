import './globals.css';
// Neutral until the page knows which practice it serves; the page sets the practice's own title after loading.
export const metadata = { title: 'VC Concierge', description: 'Book appointments and send requests to your care team.' };
export default function Layout({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html>; }
