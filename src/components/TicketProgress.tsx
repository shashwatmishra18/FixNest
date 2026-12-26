import type { TicketDetail } from '@/lib/types';

type Role = 'TENANT' | 'MANAGER' | 'TECHNICIAN';
type Status = TicketDetail['status'];
type Event = { status: Status; label: string; role: string; time?: string };
const stages: Event[] = [
    { status: 'OPEN', label: 'Reported', role: 'Tenant' },
    { status: 'ASSIGNED', label: 'Assigned', role: 'Manager' },
    { status: 'IN_PROGRESS', label: 'In progress', role: 'Technician' },
    { status: 'DONE', label: 'Completed', role: 'Technician' },
];

// Only recognise lifecycle records written by TicketService and TicketOperations.
// A note can contain the same words. Never display its text or infer a transition from it.
type RecordedEvent = Event & { time: string };
function transition(log: TicketDetail['activityLogs'][number]): RecordedEvent | undefined {
    const { action, createdAt: time } = log;
    if (action.startsWith('Ticket assigned to ')) return { ...stages[1], time };
    if (action === 'Status changed from ASSIGNED to IN_PROGRESS') return { ...stages[2], time };
    if (action === 'Status changed from IN_PROGRESS to DONE') return { ...stages[3], time };
    if (action.startsWith('REASSIGNED from ')) return { ...stages[1], label: 'Reassigned', time };
    if (action.startsWith('REOPENED from DONE to OPEN')) return { status: 'OPEN', label: 'Reopened', role: 'Manager', time };
    if (/^CANCELLED from (OPEN|ASSIGNED|IN_PROGRESS)$/.test(action)) {
        return { status: 'CANCELLED', label: 'Cancelled', role: log.user.role === 'TENANT' ? 'Tenant' : 'Manager', time };
    }
}

function timeline(ticket: TicketDetail) {
    const events: Event[] = [{ ...stages[0], time: ticket.createdAt }];
    // The demo seed creates several events in one transaction with the same timestamp.
    const order = (event: Event) => event.status === 'CANCELLED' ? stages.length : stages.findIndex(step => step.status === event.status);
    const records = ticket.activityLogs.map(transition).filter((event): event is RecordedEvent => !!event);
    records.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || order(a) - order(b));
    events.push(...records);
    const stage = stages.findIndex(step => step.status === ticket.status);
    if (events[events.length - 1].status !== ticket.status) {
        // Incomplete legacy history. The latest note's timestamp is not a status change.
        events.push(stages[stage] ?? { status: 'CANCELLED', label: 'Cancelled', role: '' });
    }
    const current = events.length - 1;
    if (stage >= 0) events.push(...stages.slice(stage + 1));
    return { events, current };
}

const nextAction: Record<Status, Record<Role, string>> = {
    OPEN: {
        TENANT: 'Your manager will assign a technician. You can add a note while you wait.',
        MANAGER: 'Choose a technician and assign this repair.',
        TECHNICIAN: 'Wait for the manager to assign this repair.',
    },
    ASSIGNED: {
        TENANT: 'The assigned technician will start the repair.',
        MANAGER: 'The technician is due to start. You can reassign the repair if needed.',
        TECHNICIAN: 'Start work when you begin the repair.',
    },
    IN_PROGRESS: {
        TENANT: 'The technician is working on your repair. You can add a note.',
        MANAGER: 'The technician will mark the repair complete. Check activity for updates.',
        TECHNICIAN: 'Add any final notes, then complete the request.',
    },
    DONE: {
        TENANT: 'The repair is complete. Contact your manager if the issue returns.',
        MANAGER: 'No action needed. Reopen the ticket if more work is required.',
        TECHNICIAN: 'Work is complete. No further action is needed.',
    },
    CANCELLED: {
        TENANT: 'This request is closed. Submit a new request if needed.',
        MANAGER: 'Cancellation is final. The history is available for reference.',
        TECHNICIAN: 'Stop work on this cancelled repair.',
    },
};

export function TicketProgress({ ticket, role }: { ticket: TicketDetail; role: Role }) {
    const { events, current } = timeline(ticket);
    return <section aria-label="Repair timeline">
        <ol className="request-progress" aria-label="Request progress">
            {events.map((event, index) => {
                const active = index === current;
                const state = active ? 'Current' : index < current ? 'Past' : 'Pending';
                return <li key={index} aria-current={active ? 'step' : undefined}
                    className={`progress-step${index <= current ? ' is-reached' : ''}${active ? ' is-current' : ''}`}>
                    <span className="block text-xs">{state}</span>
                    <strong className="block text-sm">{event.label}</strong>
                    <span className="block">{event.role}</span>
                    {event.time
                        ? <time dateTime={event.time}>{new Date(event.time).toLocaleString()}</time>
                        : active && <span>Time unavailable</span>}
                </li>;
            })}
        </ol>
        <p role="status" aria-atomic="true" className="bg-white p-4 text-sm text-teal-950">
            <strong>Next step · </strong>{nextAction[ticket.status][role]}
        </p>
    </section>;
}
