'use client';

import './globals.css';
import { ErrorPage } from '@/components/workspace/error-page';

/**
 * An error in the root layout itself: without this Next.js shows its own English "Application error"
 * page (#190). It replaces the layout, so it brings its own <html> and <body>.
 */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
