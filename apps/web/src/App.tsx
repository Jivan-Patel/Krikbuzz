import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ProtectedRoute } from './components/ProtectedRoute';
import { api } from './lib/api';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { SignupPage } from './pages/SignupPage';
import { useAuthStore } from './store/auth';

const MatchCentrePage = lazy(() =>
  import('./pages/MatchCentrePage').then((m) => ({ default: m.MatchCentrePage })),
);
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const LeaderboardPage = lazy(() =>
  import('./pages/LeaderboardPage').then((m) => ({ default: m.LeaderboardPage })),
);
const MyPredictionsPage = lazy(() =>
  import('./pages/MyPredictionsPage').then((m) => ({ default: m.MyPredictionsPage })),
);

const queryClient = new QueryClient();

function AuthHydrator() {
  const { token, setUser } = useAuthStore();

  const meQuery = useQuery({
    queryKey: ['auth', 'me', token],
    queryFn: api.me,
    enabled: Boolean(token),
    retry: false,
  });

  useEffect(() => {
    if (meQuery.data?.user) {
      setUser(meQuery.data.user);
    }
  }, [meQuery.data, setUser]);

  return null;
}

export function AppRoutes() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-slate-400 text-sm">Loading Krikbuzz Live...</div>
      }
    >
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/matches/:id" element={<MatchCentrePage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/predictions" element={<MyPredictionsPage />} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
            <Route path="/admin" element={<AdminPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthHydrator />
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
export default App;
