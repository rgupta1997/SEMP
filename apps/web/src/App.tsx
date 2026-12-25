import { useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useMatch } from 'react-router-dom';
import { useAuth, type AppRole } from './lib/auth';
import { returnAfterLogin } from './lib/browserStorage';
import { AppShell, roleHome } from './components/AppShell';
import { ConfirmProvider, ToastProvider } from './components/ui';
import { SportsLoader } from './components/SportsLoader';
import { TourProvider } from './components/onboarding/Tour';
import { HelpPage } from './pages/HelpPage';
import { PERSONAL_PLANS_ON } from '@semp/entitlements';
import { PlanPage } from './pages/PlanPage';
import { PaymentResultPage } from './pages/PaymentResultPage';
import { AuthPage } from './pages/AuthPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';

// Host / championship management (reachable by the championship's organiser)
import { CreateEventWizard } from './pages/organiser/CreateEventWizard';
import { EventLayout } from './pages/organiser/EventLayout';
import { EventDashboard } from './pages/organiser/EventDashboard';
import { EventSetupPage } from './pages/organiser/EventSetupPage';
import { SchedulePage } from './pages/organiser/SchedulePage';
import { ResultsPage } from './pages/organiser/ResultsPage';
import { StandingsPage } from './pages/organiser/StandingsPage';
import { EventStatsPage } from './pages/organiser/EventStatsPage';
import { EventSettingsPage } from './pages/organiser/EventSettingsPage';
import { EventCommunicationsPage } from './pages/organiser/EventCommunicationsPage';
import { EventAwardsPage } from './pages/organiser/EventAwardsPage';
import { EventCertificatesPage } from './pages/organiser/EventCertificatesPage';
import { EventParticipantsPage } from './pages/organiser/EventParticipantsPage';
import { EventOrganisersPage } from './pages/organiser/EventOrganisersPage';

// Organizations (multi-org membership + management)
import { OrganizationsPage } from './pages/OrganizationsPage';
import { TeamsPage } from './pages/organization/TeamsPage';
import { RosterPage } from './pages/organization/RosterPage';
import { RolesPage } from './pages/organization/RolesPage';
import { SportsProfilePage } from './pages/participant/SportsProfilePage';
import { MyGamePage } from './pages/MyGamePage';
import { OrgDashboardPage } from './pages/organization/OrgDashboardPage';
import { PlayersPage } from './pages/organization/PlayersPage';
import { CampusesPage } from './pages/organization/CampusesPage';
import { PlayerDetailPage } from './pages/organization/PlayerDetailPage';
import { OrgEventsPage } from './pages/organization/OrgEventsPage';
import { OrgAchievementsPage } from './pages/organization/OrgAchievementsPage';
import { OrgReportsPage } from './pages/organization/OrgReportsPage';
import { RollImportPage } from './pages/organization/RollImportPage';
import { CertificatesDashboard } from './pages/organization/certificates/CertificatesDashboard';
import { IssuedRegisterPage } from './pages/organization/certificates/IssuedRegisterPage';
import { CertificateDetailPage } from './pages/organization/certificates/CertificateDetailPage';
import { TemplateGalleryPage } from './pages/organization/certificates/TemplateGalleryPage';
import { TemplatePreviewPage } from './pages/organization/certificates/TemplatePreviewPage';
import { VerifyCertificatePage } from './pages/public/VerifyCertificatePage';
import { PublicProfilePage } from './pages/public/PublicProfilePage';
import { InviteAcceptPage, PENDING_INVITE_KEY } from './pages/InviteAcceptPage';
import { AdminPage } from './pages/organization/AdminPage';
import { MembersPage } from './pages/organization/MembersPage';
import { InvitationsPage } from './pages/organization/InvitationsPage';

// Officiating
import { OfficialFixturesPage } from './pages/official/OfficialFixturesPage';
import { MatchConsolePage } from './pages/official/MatchConsolePage';

// Unified landing pages (the 5 nav sections)
import { ParticipantDashboard } from './pages/participant/ParticipantDashboard';
import { ParticipantEventPage } from './pages/participant/ParticipantEventPage';
import { ParticipantMatchesPage } from './pages/participant/ParticipantMatchesPage';
import { ParticipantMatchPage } from './pages/participant/ParticipantMatchPage';
import { ParticipantAchievementsPage } from './pages/participant/ParticipantAchievementsPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { MyChampionshipsPage } from './pages/MyChampionshipsPage';

import { DesignShowcase } from './pages/DesignShowcase';
import { NotificationsPage } from './pages/NotificationsPage';
import { PlatformResource } from './pages/platform/PlatformResource';
import { PlatformOverview } from './pages/platform/PlatformOverview';
import { GrowthDashboardPage } from './pages/platform/GrowthDashboardPage';
import { PlatformUsersPage } from './pages/platform/PlatformUsersPage';
import { PlatformInstitutionsPage } from './pages/platform/PlatformInstitutionsPage';
import { PlatformDemoRequestsPage } from './pages/platform/PlatformDemoRequestsPage';
import { PlatformFeedbackPage } from './pages/platform/PlatformFeedbackPage';
import { ScheduleEmailPage } from './pages/platform/ScheduleEmailPage';
import { PlatformPlansPage } from './pages/platform/PlatformPlansPage';
import { PlatformPricingPage } from './pages/platform/PlatformPricingPage';
import { PlatformVerificationRequestsPage } from './pages/platform/PlatformVerificationRequestsPage';
import { PlatformDemosPage } from './pages/platform/PlatformDemosPage';
import { ChampionshipMatrixImportPage } from './pages/platform/ChampionshipMatrixImportPage';
import { AwardTypesPage } from './pages/platform/AwardTypesPage';
import { EventSetupListPage } from './pages/platform/EventSetupListPage';
import { EventSetupDetailPage } from './pages/platform/EventSetupDetailPage';
import { PublicChampionshipPage } from './pages/public/PublicChampionshipPage';

function HomeRedirect() {
  const { activeRole } = useAuth();
  return <Navigate to={roleHome(activeRole)} replace />;
}

// Route guard for platform-only pages.
function RequireRole({ roles, children }: { roles: AppRole[]; children: ReactNode }) {
  const { availableRoles, activeRole } = useAuth();
  const ok = roles.some((r) => availableRoles.includes(r));
  return ok ? <>{children}</> : <Navigate to={roleHome(activeRole)} replace />;
}

const SYSTEM: AppRole[] = ['system'];

function AuthenticatedRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        {/* Profile / My Game */}
        <Route path="/home" element={<MyGamePage />} />
        <Route path="/profile" element={<SportsProfilePage />} />
        <Route path="/profile/achievements" element={<ParticipantAchievementsPage />} />
        <Route path="/profile/matches" element={<ParticipantMatchesPage />} />
        <Route path="/profile/matches/:fixtureId" element={<ParticipantMatchPage />} />
        <Route path="/profile/championships/:championshipId" element={<ParticipantEventPage />} />

        {/* Organizations */}
        <Route path="/organizations" element={<OrganizationsPage />} />
        <Route path="/organizations/:orgId/overview" element={<OrgDashboardPage />} />
        <Route path="/organizations/:orgId/teams" element={<TeamsPage />} />
        <Route path="/organizations/:orgId/teams/:teamId" element={<RosterPage />} />
        <Route path="/organizations/:orgId/students" element={<PlayersPage />} />
        <Route path="/organizations/:orgId/campuses" element={<CampusesPage />} />
        <Route path="/organizations/:orgId/people/:userId" element={<PlayerDetailPage />} />
        <Route path="/organizations/:orgId/members" element={<MembersPage />} />
        <Route path="/organizations/:orgId/roles" element={<RolesPage />} />
        <Route path="/organizations/:orgId/admin" element={<AdminPage />} />
        <Route path="/organizations/:orgId/events" element={<OrgEventsPage />} />
        <Route path="/organizations/:orgId/achievements" element={<OrgAchievementsPage />} />
        <Route path="/organizations/:orgId/reports" element={<OrgReportsPage />} />
        <Route path="/organizations/:orgId/certificates" element={<CertificatesDashboard />} />
        <Route path="/organizations/:orgId/certificates/register" element={<IssuedRegisterPage />} />
        <Route path="/organizations/:orgId/certificates/templates" element={<TemplateGalleryPage />} />
        <Route path="/organizations/:orgId/certificates/templates/:templateId" element={<TemplatePreviewPage />} />
        <Route path="/organizations/:orgId/certificates/:certId" element={<CertificateDetailPage />} />
        <Route path="/organizations/:orgId/students/import" element={<RollImportPage />} />
        <Route path="/organizations/:orgId/invitations" element={<InvitationsPage />} />

        {/* Discover + Championships + Host */}
        <Route path="/discover" element={<DiscoverPage />} />
        <Route path="/championships" element={<MyChampionshipsPage />} />
        {/* The old host list duplicated My events; straight to the creation wizard instead. */}
        <Route path="/host" element={<Navigate to="/championships/new" replace />} />
        <Route path="/championships/new" element={<CreateEventWizard />} />
        <Route path="/championships/:eventId" element={<EventLayout />}>
          <Route index element={<EventDashboard />} />
          <Route path="setup" element={<EventSetupPage />} />
          <Route path="organisers" element={<EventOrganisersPage />} />
          <Route path="participants" element={<EventParticipantsPage />} />
          <Route path="schedule" element={<SchedulePage />} />
          <Route path="results" element={<ResultsPage />} />
          <Route path="standings" element={<StandingsPage />} />
          <Route path="stats" element={<EventStatsPage />} />
          <Route path="communications" element={<EventCommunicationsPage />} />
          <Route path="awards" element={<EventAwardsPage />} />
          <Route path="certificates" element={<EventCertificatesPage />} />
          <Route path="settings" element={<EventSettingsPage />} />
        </Route>

        {/* Officiating */}
        <Route path="/officiating" element={<OfficialFixturesPage />} />
        <Route path="/score/:fixtureId" element={<MatchConsolePage />} />

        {/* Platform (system admin only) */}
        <Route path="/platform/overview" element={<RequireRole roles={SYSTEM}><PlatformOverview /></RequireRole>} />
        <Route path="/platform/growth" element={<RequireRole roles={SYSTEM}><GrowthDashboardPage /></RequireRole>} />
        <Route path="/platform/users" element={<RequireRole roles={SYSTEM}><PlatformUsersPage /></RequireRole>} />
        <Route path="/platform/demo-requests" element={<RequireRole roles={SYSTEM}><PlatformDemoRequestsPage /></RequireRole>} />
        <Route path="/platform/feedback" element={<RequireRole roles={SYSTEM}><PlatformFeedbackPage /></RequireRole>} />
        <Route path="/platform/schedule-email" element={<RequireRole roles={SYSTEM}><ScheduleEmailPage /></RequireRole>} />
        <Route path="/platform/plans" element={<RequireRole roles={SYSTEM}><PlatformPlansPage /></RequireRole>} />
        <Route path="/platform/pricing" element={<RequireRole roles={SYSTEM}><PlatformPricingPage /></RequireRole>} />
        <Route path="/platform/verification-requests" element={<RequireRole roles={SYSTEM}><PlatformVerificationRequestsPage /></RequireRole>} />
        <Route path="/platform/demos" element={<RequireRole roles={SYSTEM}><PlatformDemosPage /></RequireRole>} />
        <Route path="/platform/organizations" element={<RequireRole roles={SYSTEM}><PlatformInstitutionsPage /></RequireRole>} />
        <Route path="/platform/import-setup" element={<RequireRole roles={SYSTEM}><ChampionshipMatrixImportPage /></RequireRole>} />
        <Route path="/platform/event-setup" element={<RequireRole roles={SYSTEM}><EventSetupListPage /></RequireRole>} />
        <Route path="/platform/award-types" element={<RequireRole roles={SYSTEM}><AwardTypesPage /></RequireRole>} />
        <Route path="/platform/event-setup/:id" element={<RequireRole roles={SYSTEM}><EventSetupDetailPage /></RequireRole>} />
        <Route path="/platform/:key" element={<RequireRole roles={SYSTEM}><PlatformResource /></RequireRole>} />

        {/* Notifications + help + design system - any authenticated user */}
        <Route path="/notifications" element={<NotificationsPage />} />
        {/* Personal plans are not on sale - /plans goes home until they are. */}
        <Route path="/plans" element={PERSONAL_PLANS_ON ? <PlanPage /> : <Navigate to="/home" replace />} />
        <Route path="/billing/payment/:orderId" element={<PaymentResultPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/design" element={<DesignShowcase />} />

        {/* Catch all */}
        <Route path="*" element={<HomeRedirect />} />
      </Route>
    </Routes>
  );
}

function AppRoutes() {
  const { ctx, loading, reconnecting, logout, justLoggedIn, clearJustLoggedIn, activeRole } = useAuth();

  // Consume the one-shot login flag once we've acted on it (below).
  useEffect(() => { if (justLoggedIn) { clearJustLoggedIn(); returnAfterLogin.clear(); } }, [justLoggedIn, clearJustLoggedIn]);

  // Every route match is read before the first early return below: a hook skipped by
  // a return changes the hook count between renders, which React does not forgive.
  const publicMatch = useMatch('/c/:token');
  const verifyMatch = useMatch('/verify/:token');
  const verifyRoot = useMatch('/verify');
  const publicProfileMatch = useMatch('/p/:handle');
  const inviteMatch = useMatch('/invites/:token');

  // Public, view-only share link - rendered with no sidebar/login, regardless of
  // whether the visitor is signed in (so the link works for anyone).
  if (publicMatch?.params.token) return <PublicChampionshipPage token={publicMatch.params.token} />;

  // Certificate verification, outside the shell and outside auth for the same
  // reason: the whole value of a certificate is that a STRANGER can check it. An
  // employer or a selector has no account here, and a verifier that asked them to
  // sign in would verify nothing for the people who most need it. Matched before
  // the signed-out redirect below so it works whoever opens it.
  if (verifyMatch || verifyRoot) return <VerifyCertificatePage token={verifyMatch?.params.token} />;

  // Public sports profile - outside the shell and outside auth for the same
  // reason: a profile someone chose to make public has to be openable by a
  // stranger with no account, or "public" does not mean anything.
  if (publicProfileMatch) return <PublicProfilePage handle={publicProfileMatch.params.handle} />;

  // An emailed invitation. Also matched ahead of the signed-out redirect, and for the
  // same reason as the two above: the recipient usually has no account yet, and a
  // login wall reached from an email - with no statement of what it is for - is
  // indistinguishable from a phishing page.
  if (inviteMatch?.params.token) return <InviteAcceptPage token={inviteMatch.params.token} />;

  // A full refresh: sport icons and a quote while the session loads.
  if (loading) return (
    <SportsLoader notice={reconnecting && (
      <>
        <span className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" aria-hidden />
          Can't reach the server. Retrying - you're still signed in.
        </span>
        {/* A way out if the server stays down: a fresh page with no saved sign-in. */}
        <button type="button" className="font-semibold underline underline-offset-2"
          onClick={() => { logout(); window.location.reload(); }}>
          Sign out instead
        </button>
      </>
    )} />
  );
  // Logged out: a public marketing landing page at the root, with the sign-in
  // screen at /login. Any other path falls through to the landing page.
  if (!ctx) return (
    <Routes>
      <Route path="/" element={<AuthPage />} />
      <Route path="/login" element={<AuthPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
  // Provisioned logins must set their own password before they can use the app.
  if (ctx.user.must_change_password) return <ChangePasswordPage />;
  // Somebody who followed an invitation link had to sign in first, which cost them
  // the URL. Put them back on it rather than on their dashboard, where the invitation
  // they came to accept would be nowhere in sight.
  const pendingInvite = sessionStorage.getItem(PENDING_INVITE_KEY);
  if (pendingInvite) {
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    return <Navigate to={`/invites/${pendingInvite}`} replace />;
  }
  // After an explicit login/signup, bounce to the role's home so the previous
  // session's last-visited URL never renders. Initial token refresh skips this.
  // Back to the page that sent the visitor to sign in (e.g. a public share link), else home.
  if (justLoggedIn) return <Navigate to={returnAfterLogin.get() ?? roleHome(activeRole)} replace />;
  return <AuthenticatedRoutes />;
}

export function App() {
  return (
    // basename comes from Vite's `base` (see vite.config.ts) rather than being
    // written out again here, because the two MUST agree: `base` decides where the
    // built assets live, basename decides which URL prefix the router strips. If
    // they ever disagreed the app would load its JS and then route every path to
    // the catch-all. One value, no drift.
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <ToastProvider>
        <ConfirmProvider>
          <TourProvider>
            <AppRoutes />
          </TourProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
