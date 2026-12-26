import { Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { liveQuery } from 'dexie';
import { from } from 'rxjs';

/**
 * A signal that always holds the latest result of a database query.
 * Dexie re-runs the query whenever the tables it reads change, so screens
 * update by themselves when sync stores new tasks or messages.
 * Must be called in an injection context (e.g. a component field).
 */
export function live<T>(query: () => T | Promise<T>, initialValue: T): Signal<T> {
  return toSignal(from(liveQuery(query)), { initialValue }) as Signal<T>;
}
