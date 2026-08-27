import Link from 'next/link';
import BrandMark from '@/components/ui/BrandMark';
import { buttonClasses } from '@/components/ui/Button';

export default function NotFound() {
  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center overflow-hidden p-6 text-center">
      <div className="bg-disco absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" aria-hidden="true" />
      <div className="relative space-y-6 animate-fade-up">
        <BrandMark className="justify-center" />
        <p className="font-display text-[clamp(6rem,20vw,11rem)] font-bold leading-none tracking-[-0.05em] text-primary">404</p>
        <div className="space-y-2">
          <h1 className="font-display text-heading-xl font-semibold">Page not found</h1>
          <p className="mx-auto max-w-sm text-body-md text-ink-2">The page you asked for does not exist or has moved.</p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
          <Link href="/projects" className={buttonClasses()}>
            Go to your projects
          </Link>
          <Link href="/" className={buttonClasses({ variant: 'ghost' })}>
            Back home
          </Link>
        </div>
      </div>
    </div>
  );
}
