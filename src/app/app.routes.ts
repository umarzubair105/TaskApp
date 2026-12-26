import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { AppStartService } from './app-start.service';
import { IdentityService } from './core/identity.service';

/** Send people without an identity to the setup screen. */
const needsIdentity: CanActivateFn = async () => {
  // inject() must run before the first await
  const start = inject(AppStartService);
  const identity = inject(IdentityService);
  const router = inject(Router);
  await start.boot();
  return identity.hasIdentity() ? true : router.parseUrl('/setup');
};

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'rooms' },
  { path: 'setup', loadComponent: () => import('./pages/setup.page').then(m => m.SetupPage) },
  { path: 'rooms', canActivate: [needsIdentity], loadComponent: () => import('./pages/rooms.page').then(m => m.RoomsPage) },
  { path: 'join', canActivate: [needsIdentity], loadComponent: () => import('./pages/join.page').then(m => m.JoinPage) },
  { path: 'add', canActivate: [needsIdentity], loadComponent: () => import('./pages/add-member.page').then(m => m.AddMemberPage) },
  { path: 'settings', canActivate: [needsIdentity], loadComponent: () => import('./pages/settings.page').then(m => m.SettingsPage) },
  { path: 'room/:roomId', canActivate: [needsIdentity], loadComponent: () => import('./pages/room.page').then(m => m.RoomPage) },
  { path: 'room/:roomId/add', canActivate: [needsIdentity], loadComponent: () => import('./pages/add-member.page').then(m => m.AddMemberPage) },
  { path: 'room/:roomId/manage', canActivate: [needsIdentity], loadComponent: () => import('./pages/room-settings.page').then(m => m.RoomSettingsPage) },
  { path: 'room/:roomId/member/:pubkey', canActivate: [needsIdentity], loadComponent: () => import('./pages/member.page').then(m => m.MemberPage) },
  { path: 'room/:roomId/task/new', canActivate: [needsIdentity], loadComponent: () => import('./pages/task-edit.page').then(m => m.TaskEditPage) },
  { path: 'room/:roomId/task/:taskId', canActivate: [needsIdentity], loadComponent: () => import('./pages/task-detail.page').then(m => m.TaskDetailPage) },
  { path: 'room/:roomId/task/:taskId/edit', canActivate: [needsIdentity], loadComponent: () => import('./pages/task-edit.page').then(m => m.TaskEditPage) },
  { path: 'room/:roomId/chat/:conversationId', canActivate: [needsIdentity], loadComponent: () => import('./pages/chat.page').then(m => m.ChatPage) },
  { path: '**', redirectTo: 'rooms' },
];
