import type { DomainEvent } from "@/domain/schemas";

type Listener<T extends DomainEvent["type"] = DomainEvent["type"]> = (
  event: Extract<DomainEvent, { type: T }>
) => void;

type AnyListener = (event: DomainEvent) => void;

class TypedEventBus {
  private listeners = new Map<string, Set<AnyListener>>();
  private wildcard = new Set<AnyListener>();

  on<T extends DomainEvent["type"]>(type: T, fn: Listener<T>): () => void {
    const set = this.listeners.get(type) ?? new Set<AnyListener>();
    const wrapped: AnyListener = (ev) => fn(ev as Extract<DomainEvent, { type: T }>);
    set.add(wrapped);
    this.listeners.set(type, set);
    return () => set.delete(wrapped);
  }

  onAny(fn: AnyListener): () => void {
    this.wildcard.add(fn);
    return () => this.wildcard.delete(fn);
  }

  emit(event: DomainEvent): void {
    const set = this.listeners.get(event.type);
    if (set) {
      set.forEach((fn) => {
        try {
          fn(event);
        } catch (err) {
          console.warn("[EventBus] listener error", err);
        }
      });
    }
    this.wildcard.forEach((fn) => {
      try {
        fn(event);
      } catch (err) {
        console.warn("[EventBus] wildcard error", err);
      }
    });
  }
}

export const eventBus = new TypedEventBus();
