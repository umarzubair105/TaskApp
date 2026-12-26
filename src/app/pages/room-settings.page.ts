import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonLabel, IonList, IonListHeader,
  IonNote, IonTitle, IonToggle, IonToolbar,
} from '@ionic/angular';
import { db } from '../core/db';
import { LocalRoom, RoomGroup } from '../core/models';
import { RoomService } from '../core/room.service';
import * as rules from '../core/rules';
import { TaskService } from '../core/task.service';
import { live } from '../shared/live';
import { UiService } from '../shared/ui.service';

/** Admin screen: name, rules, groups, clean-up, leave/delete. */
@Component({
  selector: 'app-room-settings',
  imports: [FormsModule, IonBackButton, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonLabel,
    IonList, IonListHeader, IonNote, IonTitle, IonToggle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button [defaultHref]="'/room/' + roomId" /></ion-buttons>
        <ion-title>Manage room</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      @if (s(); as s) {
        <ion-list>
          <ion-item button (click)="rename()"><ion-label>Name<p>{{ s.name }}</p></ion-label></ion-item>
        </ion-list>

        <ion-list>
          <ion-list-header>Rules</ion-list-header>
          <ion-item>
            <ion-toggle [checked]="s.settings.membersCanCreateTasks"
              (ionChange)="setting({ membersCanCreateTasks: $event.detail.checked })">Members can create tasks</ion-toggle>
          </ion-item>
          <ion-item>
            <ion-input type="number" min="0" label="Auto-delete done tasks after (days, 0 = never)" labelPlacement="stacked"
              [value]="s.settings.autoDeleteDoneAfterDays" (ionChange)="setting({ autoDeleteDoneAfterDays: num($event.detail.value) })" />
          </ion-item>
          <ion-item>
            <ion-input type="number" min="1" label="Largest attachment (MB)" labelPlacement="stacked"
              [value]="s.settings.maxAttachmentMb" (ionChange)="setting({ maxAttachmentMb: num($event.detail.value) || 20 })" />
          </ion-item>
        </ion-list>

        <ion-list>
          <ion-list-header>
            <ion-label>Groups</ion-label>
            <ion-button (click)="addGroup()">Add group</ion-button>
          </ion-list-header>
          @for (g of s.groups; track g.id) {
            <ion-item>
              <ion-label>
                <h3>{{ g.name }}</h3>
                <p>{{ g.everyone ? 'Everyone' : memberNames(g) || 'No members yet' }}</p>
              </ion-label>
              @if (!g.everyone) {
                <ion-toggle slot="end" [checked]="g.adminsCanRead" (ionChange)="setGroup(g, { adminsCanRead: $event.detail.checked })">
                  Admins can read
                </ion-toggle>
              }
            </ion-item>
            <ion-item lines="full">
              <ion-button size="small" fill="clear" (click)="renameGroup(g)">Rename</ion-button>
              @if (!g.everyone) { <ion-button size="small" fill="clear" color="danger" (click)="removeGroup(g)">Remove</ion-button> }
            </ion-item>
          }
          <ion-item lines="none"><ion-note>Add or remove people from groups on each member's page. Private chats
            between two people are never visible to admins.</ion-note></ion-item>
        </ion-list>

        <ion-list>
          <ion-list-header>Clean up</ion-list-header>
          <ion-item>
            <ion-input type="number" min="0" label="Delete done tasks older than (days)" labelPlacement="stacked" [(ngModel)]="days" />
          </ion-item>
          <ion-button expand="block" fill="outline" class="ion-margin" (click)="bulkDelete()">Delete old done tasks</ion-button>
        </ion-list>

        <ion-list>
          <ion-list-header>Danger zone</ion-list-header>
          <ion-button expand="block" color="danger" fill="outline" class="ion-margin" (click)="deleteRoom()">Delete room for everyone</ion-button>
        </ion-list>
      }
    </ion-content>
  `,
})
export class RoomSettingsPage {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rooms = inject(RoomService);
  private tasks = inject(TaskService);
  private ui = inject(UiService);
  readonly roomId = this.route.snapshot.paramMap.get('roomId')!;
  private room = live(() => db.rooms.get(this.roomId), undefined as LocalRoom | undefined);
  readonly s = computed(() => this.room()?.state);
  days = 30;

  num(v: unknown) { return Math.max(0, Math.floor(Number(v) || 0)); }

  memberNames(g: RoomGroup) {
    const s = this.s()!;
    return rules.groupMembers(s, g).map(pk => rules.memberName(s, pk)).join(', ');
  }

  async rename() {
    const n = await this.ui.prompt('Room name', 'Name', this.s()?.name);
    if (n) await this.ui.run(() => this.rooms.rename(this.roomId, n));
  }

  setting(p: Parameters<RoomService['updateSettings']>[1]) { this.ui.run(() => this.rooms.updateSettings(this.roomId, p)); }

  async addGroup() {
    const n = await this.ui.prompt('New group', 'e.g. Grandparents');
    if (n) await this.ui.run(() => this.rooms.addGroup(this.roomId, n, true));
  }

  async renameGroup(g: RoomGroup) {
    const n = await this.ui.prompt('Group name', 'Name', g.name);
    if (n) await this.ui.run(() => this.rooms.updateGroup(this.roomId, g.id, { name: n }));
  }

  setGroup(g: RoomGroup, p: { adminsCanRead: boolean }) { this.ui.run(() => this.rooms.updateGroup(this.roomId, g.id, p)); }

  async removeGroup(g: RoomGroup) {
    if (await this.ui.confirm(`Remove ${g.name}?`, 'The group and its chat list are removed for everyone.', 'Remove', true)) {
      await this.ui.run(() => this.rooms.removeGroup(this.roomId, g.id));
    }
  }

  async bulkDelete() {
    const old = await this.tasks.doneOlderThan(this.roomId, this.num(this.days));
    if (!old.length) { await this.ui.toast('No done tasks that old.'); return; }
    if (await this.ui.confirm('Delete tasks?', `${old.length} done task(s) will be removed from everyone's devices.`, 'Delete', true)) {
      await this.ui.run(() => this.tasks.delete(this.roomId, old.map(t => t.id)), `Deleted ${old.length} task(s)`);
    }
  }

  async deleteRoom() {
    if (!(await this.ui.confirm('Delete room?', 'Everyone is removed and the room disappears from their devices.', 'Delete', true))) return;
    const ok = await this.ui.run(() => this.rooms.deleteRoom(this.roomId).then(() => true));
    if (ok) await this.router.navigateByUrl('/rooms', { replaceUrl: true });
  }
}
