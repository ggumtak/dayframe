import type { ComponentProps } from 'react';
import type { Stack } from 'expo-router';

type StackRouter = NonNullable<ComponentProps<typeof Stack>['UNSTABLE_router']>;

/**
 * A `dangerouslySingular` screen asked for while it lies under others is opened anew and the covered one goes.
 * The router would move the covered one to the top, and Android cannot move a native screen: after
 * "View already has a parent" nothing opened later is shown.
 */
export const reopenSingular: StackRouter = (original) => ({
  getStateForAction: (state, action, options) => {
    const { type, payload } = action as { type: string; payload?: { name?: string; params?: object } };
    const name = payload?.name;
    const getId = name && (type === 'PUSH' || type === 'NAVIGATE') ? options.routeGetIdList[name] : undefined;
    const id = getId?.({ params: payload?.params });
    if (!getId || id === undefined) return original.getStateForAction(state, action, options);
    const covered = (route: (typeof state.routes)[number], index: number) =>
      index < state.index && route.name === name && getId({ params: route.params }) === id;
    const routes = state.routes.filter((route, index) => !covered(route, index));
    const gone = state.routes.length - routes.length;
    return original.getStateForAction(gone ? { ...state, routes, index: state.index - gone } : state, action, options);
  },
});
