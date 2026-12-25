import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="max-w-md mx-auto mt-16 text-center space-y-3 bg-white border border-paper-200 rounded-md p-8">
      <div className="text-5xl font-extrabold font-mono score-nums text-turf-600">404</div>
      <h1 className="text-xl font-extrabold text-slate-900">Page not found</h1>
      <p className="text-slate-600 text-sm">
        The page you are looking for does not exist or has been moved.
      </p>
      <Link
        to="/"
        className="inline-block px-5 py-2 rounded text-sm font-bold bg-turf-500 hover:bg-turf-600 text-white transition-colors"
      >
        Back to Home
      </Link>
    </div>
  );
}
