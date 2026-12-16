import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { isMarketingHost } from '../lib/site.js';
import { MarketingGate } from '../pages/MarketingGate.js';
import { ToApp } from '../pages/ToApp.js';
import { AuthenticatedLayout } from '../components/AuthenticatedLayout.js';
import { RequireRole } from '../components/RequireRole.js';
import { UsersPage } from '../pages/admin/UsersPage.js';
import { CompaniesPage } from '../pages/admin/CompaniesPage.js';
import { LeadersPage } from '../pages/operator/LeadersPage.js';
import { ActivityCreatePage } from '../pages/leader/ActivityCreatePage.js';
import { MultiDayCreatePage } from '../pages/leader/MultiDayCreatePage.js';
import { AnalysisPage } from '../pages/leader/AnalysisPage.js';
import { ActivitiesPage } from '../pages/leader/ActivitiesPage.js';
import { ActivityDetailPage } from '../pages/leader/ActivityDetailPage.js';
import { GroupDetailPage } from '../pages/leader/GroupDetailPage.js';
import { GroupsPage } from '../pages/leader/GroupsPage.js';
import { HomeRedirect } from '../pages/HomeRedirect.js';
import { InvitePage } from '../pages/InvitePage.js';
import { LoginPage } from '../pages/LoginPage.js';
import { RegisterPage } from '../pages/RegisterPage.js';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage.js';
import { ResetPasswordPage } from '../pages/ResetPasswordPage.js';
import { VerifyEmailPage } from '../pages/VerifyEmailPage.js';

const appRoutes: RouteObject[] = [
  { path: '/', element: <HomeRedirect /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  // Public: an invitation link is opened by someone who has no account yet.
  { path: '/invite', element: <InvitePage /> },
  // Public: the confirmation link is opened from an email, signed in or not.
  // Public: forgetting a password happens signed out; the reset link is opened from an email.
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/verify-email', element: <VerifyEmailPage /> },
  {
    element: <AuthenticatedLayout />,
    children: [
      {
        element: <RequireRole roles={['leader', 'operator', 'admin']} />,
        children: [
          { path: '/groups', element: <GroupsPage /> },
          { path: '/activities', element: <ActivitiesPage /> },
          { path: '/analysis', element: <AnalysisPage /> },
          { path: '/groups/:id', element: <GroupDetailPage /> },
          { path: '/groups/:groupId/activities/new', element: <ActivityCreatePage /> },
          { path: '/groups/:groupId/multi-day/new', element: <MultiDayCreatePage /> },
          { path: '/activities/:id', element: <ActivityDetailPage /> },
        ],
      },
      {
        element: <RequireRole roles={['admin']} />,
        children: [
          { path: '/admin/users', element: <UsersPage /> },
          { path: '/admin/companies', element: <CompaniesPage /> },
        ],
      },
      {
        element: <RequireRole roles={['operator']} />,
        children: [{ path: '/operator/leaders', element: <LeadersPage /> }],
      },
    ],
  },
];

// `www.` is the landing page and nothing else; any other path there is really an app path.
const marketingRoutes: RouteObject[] = [
  { path: '/', element: <MarketingGate /> },
  { path: '*', element: <ToApp /> },
];

export const router = createBrowserRouter(isMarketingHost ? marketingRoutes : appRoutes);
