import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { ChangeRequest, ReqUser } from './cr.models';

@Injectable({ providedIn: 'root' })
export class CrApiService {
  private readonly base = '/api';

  constructor(private readonly http: HttpClient) {}

  users(): Observable<ReqUser[]> {
    return this.http.get<ReqUser[]>(`${this.base}/users`);
  }

  list(user: string, status: string): Observable<ChangeRequest[]> {
    let params = new HttpParams().set('user', user);
    if (status) params = params.set('status', status);
    return this.http.get<ChangeRequest[]>(`${this.base}/change-requests`, { params });
  }

  get(user: string, id: string): Observable<ChangeRequest> {
    return this.http.get<ChangeRequest>(`${this.base}/change-requests/${id}`, {
      params: new HttpParams().set('user', user),
    });
  }

  act(user: string, id: string, action: string, body: Record<string, unknown> = {}): Observable<ChangeRequest> {
    return this.http.post<ChangeRequest>(`${this.base}/change-requests/${id}/actions/${action}`, body, {
      params: new HttpParams().set('user', user),
    });
  }
}
