import type { User } from 'firebase/auth';

export interface SmsGatewayStatus {
  configured: boolean;
  scheduledCount: number;
  awaitingGatewayCount?: number;
  sentCount?: number;
  failedCount?: number;
}

export interface ServerSmsTriggerUpdate {
  triggerId: string;
  appointmentId: string;
  status: 'sent' | 'failed';
  sentAt?: string;
  lastError?: string;
}

export async function fetchSmsGatewayStatus(user: User): Promise<SmsGatewayStatus> {
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/sms/status', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return { configured: false, scheduledCount: 0 };
    return (await res.json()) as SmsGatewayStatus;
  } catch {
    return { configured: false, scheduledCount: 0 };
  }
}

export async function scheduleServerSmsTrigger(
  user: User,
  payload: {
    triggerId: string;
    appointmentId: string;
    customerPhone: string;
    message: string;
    sendAt: string;
  }
): Promise<{
  ok: boolean;
  status?: 'scheduled' | 'sent' | 'cancelled' | 'awaiting_gateway' | 'failed';
  gatewayConfigured?: boolean;
}> {
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/sms/schedule', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { ok: false };
    return (await res.json()) as {
      ok: boolean;
      status?: 'scheduled' | 'sent' | 'cancelled' | 'awaiting_gateway' | 'failed';
      gatewayConfigured?: boolean;
    };
  } catch {
    return { ok: false };
  }
}

export async function syncServerSmsTriggers(
  user: User,
  triggers: Array<{
    triggerId: string;
    appointmentId: string;
    ownerUid: string;
    customerPhone: string;
    message: string;
    sendAt: string;
    status: string;
  }>
): Promise<{
  ok: boolean;
  gatewayConfigured: boolean;
  updates: ServerSmsTriggerUpdate[];
}> {
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/sms/sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ triggers }),
    });
    if (!res.ok) return { ok: false, gatewayConfigured: false, updates: [] };
    return (await res.json()) as {
      ok: boolean;
      gatewayConfigured: boolean;
      updates: ServerSmsTriggerUpdate[];
    };
  } catch {
    return { ok: false, gatewayConfigured: false, updates: [] };
  }
}

export async function runDueServerSmsTriggers(user: User): Promise<{
  ok: boolean;
  gatewayConfigured: boolean;
  updates: ServerSmsTriggerUpdate[];
}> {
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/sms/run-due', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    if (!res.ok) return { ok: false, gatewayConfigured: false, updates: [] };
    return (await res.json()) as {
      ok: boolean;
      gatewayConfigured: boolean;
      updates: ServerSmsTriggerUpdate[];
    };
  } catch {
    return { ok: false, gatewayConfigured: false, updates: [] };
  }
}

export async function cancelServerSmsTrigger(
  user: User,
  payload: { triggerId?: string; appointmentId?: string }
): Promise<void> {
  try {
    const token = await user.getIdToken();
    await fetch('/api/sms/cancel', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-blocking fallback: Firestore trigger status remains authoritative
  }
}

export async function dispatchServerSms(
  user: User,
  payload: { triggerId?: string; customerPhone: string; message: string }
): Promise<{ sent: boolean; provider: 'twilio' | 'unconfigured'; error?: string }> {
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/sms/dispatch', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      sent?: boolean;
      provider?: 'twilio' | 'unconfigured';
      error?: string;
    };
    return {
      sent: Boolean(data.sent),
      provider: data.provider || 'unconfigured',
      error: data.error,
    };
  } catch (err) {
    return {
      sent: false,
      provider: 'unconfigured',
      error: err instanceof Error ? err.message : 'Unable to reach SMS service.',
    };
  }
}
