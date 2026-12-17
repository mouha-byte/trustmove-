import { useEffect, useMemo } from 'react';
import {
  matchRoutes,
  useLocation,
  useNavigate,
  useRoutes,
  type Location,
  type RouteObject,
} from 'react-router-dom';
import { ensureRouteSegment, splitRouteSegment } from './segments';

interface SegmentedRoutesProps {
  routes: RouteObject[];
}

/**
 * Centralized randomized-segment routing layer.
 *
 * The real route table stays unchanged — this component matches routes
 * against the pathname with the trailing `/<segment>` removed, and rewrites
 * the URL (history replace, never push) whenever a navigated-to route has no
 * segment yet. Because the rewrite goes through `navigate({ replace: true })`,
 * browser back/forward only ever sees segmented URLs, query strings and
 * hashes are preserved, and no redirect loop is possible: once the segment is
 * present the effect is a no-op.
 */
export default function SegmentedRoutes({ routes }: SegmentedRoutesProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { basePath, segment } = splitRouteSegment(location.pathname);

  // Only tokenize paths that match a concrete (non-splat) route. Unknown
  // paths must reach the '*' redirect FIRST: <Navigate> fires its effect
  // once on mount, so if we appended a segment before the redirect landed,
  // the catch-all would re-match the still-unknown base path and the app
  // would be stuck on a blank screen.
  //
  // Routes flagged with `handle.skipSegment` (declared redirects such as
  // legacy `transitaires/:id` -> `/admin/transitaires/:id`) are skipped for
  // the same reason: their <Navigate>/<LegacyRedirect> fires in this same
  // commit BEFORE this parent effect runs. Appending here would navigate
  // with the stale pre-redirect location and overwrite the redirect —
  // the <Navigate> never re-fires (its effect deps are unchanged), leaving
  // a permanently blank outlet. Letting the redirect land first means the
  // canonical target gets its segment on the next render instead.
  const { hasConcreteMatch, leafIsRedirect } = useMemo(() => {
    const matches = matchRoutes(routes, { pathname: basePath });
    const leaf = matches?.[matches.length - 1];
    const handle = leaf?.route.handle as { skipSegment?: boolean } | undefined;
    return {
      hasConcreteMatch: !!matches?.some(
        (m) => typeof m.route.path === 'string' && m.route.path !== '*',
      ),
      leafIsRedirect: handle?.skipSegment === true,
    };
  }, [routes, basePath]);

  useEffect(() => {
    // Already segmented, root path, not a real route, or a redirect leaf —
    // nothing to do.
    if (segment || basePath === '/' || !hasConcreteMatch || leafIsRedirect) return;
    const token = ensureRouteSegment(basePath);
    navigate(
      {
        pathname:
          basePath === '/' ? `/${token}` : `${basePath}/${token}`,
        search: location.search,
        hash: location.hash,
      },
      { replace: true },
    );
  }, [
    location.pathname,
    location.search,
    location.hash,
    basePath,
    segment,
    hasConcreteMatch,
    leafIsRedirect,
    navigate,
  ]);

  // Route matching always sees the segment-free path. When no segment is
  // present, basePath === pathname, so this is a no-op until the rewrite
  // above lands.
  const routesLocation = useMemo<Location>(
    () => ({ ...location, pathname: basePath }),
    [location, basePath],
  );

  return useRoutes(routes, routesLocation);
}
