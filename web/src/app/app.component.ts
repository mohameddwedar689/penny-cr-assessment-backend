import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CrApiService } from './cr-api.service';
import { ApiErrorBody, CR_STATUSES, ChangeRequest, ReqUser } from './cr.models';
import { UiAction, allowedActions } from './cr-permissions';

const ACTION_LABELS: Record<UiAction, string> = {
  submit: 'Submit',
  sendForApproval: 'Send for approval',
  approve: 'Approve',
  return: 'Return for rework',
  reject: 'Reject',
  apply: 'Apply',
  voteApprove: 'Vote approve',
  voteReject: 'Vote reject',
};

@Component({
  selector: 'app-root',
  imports: [CommonModule, FormsModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  users: ReqUser[] = [];
  currentUserId = 'alice';
  statusFilter = '';
  statuses = CR_STATUSES;
  crs: ChangeRequest[] = [];
  selected: ChangeRequest | null = null;
  error = '';
  loading = false;
  busyAction = '';

  constructor(private readonly api: CrApiService) {}

  ngOnInit(): void {
    this.api.users().subscribe({
      next: (users) => {
        this.users = users;
        if (!users.some((user) => user.id === this.currentUserId) && users.length > 0) {
          this.currentUserId = users[0].id;
        }
        this.refresh();
      },
      error: (err) => this.showError(err),
    });
  }

  get currentUser(): ReqUser | undefined {
    return this.users.find((user) => user.id === this.currentUserId);
  }

  onUserChange(): void {
    this.selected = null;
    this.refresh();
  }

  onStatusChange(): void {
    this.refresh();
  }

  refresh(): void {
    this.loading = true;
    this.error = '';
    this.api.list(this.currentUserId, this.statusFilter).subscribe({
      next: (crs) => {
        this.crs = crs;
        this.loading = false;
      },
      error: (err) => {
        this.crs = [];
        this.loading = false;
        this.showError(err);
      },
    });
  }

  select(cr: ChangeRequest): void {
    this.error = '';
    this.api.get(this.currentUserId, cr.id).subscribe({
      next: (full) => {
        this.selected = full;
      },
      error: (err) => this.showError(err),
    });
  }

  allowed(cr: ChangeRequest): UiAction[] {
    const user = this.currentUser;
    return user ? allowedActions(user, cr) : [];
  }

  actionLabel(action: UiAction): string {
    return ACTION_LABELS[action];
  }

  run(action: UiAction, cr: ChangeRequest): void {
    const apiAction = action === 'voteApprove' || action === 'voteReject' ? 'vote' : action;
    const body =
      action === 'voteApprove' ? { decision: 'APPROVE' } : action === 'voteReject' ? { decision: 'REJECT' } : {};

    this.busyAction = action;
    this.error = '';
    this.api.act(this.currentUserId, cr.id, apiAction, body).subscribe({
      next: (updated) => {
        this.selected = updated;
        this.busyAction = '';
        this.refresh();
      },
      error: (err) => {
        this.busyAction = '';
        this.showError(err);
      },
    });
  }

  private showError(err: unknown): void {
    const httpError = err as HttpErrorResponse;
    const body = httpError?.error as ApiErrorBody | string | undefined;
    if (body && typeof body === 'object' && 'message' in body) {
      this.error = `${body.code}: ${body.message}`;
      return;
    }
    if (typeof body === 'string') {
      this.error = body;
      return;
    }
    this.error = httpError?.message ?? 'Request failed';
  }
}
