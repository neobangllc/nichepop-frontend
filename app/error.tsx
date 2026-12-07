'use client';

import { ErrorPage } from '@/components/workspace/error-page';

/** Next.js App Router 全局错误处理页面: errors below the root layout. */
export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPage {...props} />;
}
