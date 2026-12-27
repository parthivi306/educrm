/** Turns the activity log's codes into words a manager can read. */
const ACTIONS: Record<string, string> = {
  'student.view': 'Opened a student', 'student.list': 'Saw a list of students', 'student.accept': 'Accepted a student', 'student.allocate': 'Gave out a new student', 'student.close': 'Closed a student', 'student.reopen': 'Reopened a student',
  'student.reassign': 'Moved a student', 'student.takeover': 'Took over a student', 'student.cover': 'Arranged cover', 'student.identity': 'Answered “same person?”', 'student.details': 'Corrected details', 'student.pass': 'Passed to another team', 'student.outcome': 'Saved a counselling outcome', 'student.export': 'Tried to export students',
  'student.read': 'Tried to open a student', 'student.contact': 'Tried to contact a student', 'student.record': 'Tried to write in a record', 'contact.reveal': 'Asked for a phone number', 'contact.change': 'Student changed a contact',
  'message.dispatch': 'Sending check', 'message.handover': 'Handed to the provider', 'message.status': 'Provider reported back', 'message.receive': 'Message received', 'message.cancel': 'Cancelled a message', 'message.release': 'Released a held message',
  'call.start': 'Started a call', 'call.end': 'Call ended', 'permission.change': 'Contact permission changed', 'share.ask': 'Asked to share details', 'share.decide': 'Student answered about sharing', 'share.send': 'Shared with a university', 'application.share': 'Tried to share with a university', 'application.move': 'Updated an application', 'application.pick': 'Student chose a programme',
  'suggestion.settle': 'Answered a suggestion', 'enquiry.receive': 'New enquiry', 'link.open': 'Private link opened', 'session.leave': 'Student left the private page',
  'signin.password': 'Password check', 'signin.passkey': 'Passkey check', 'signin.code': 'One-time code check', 'signin.code_issued': 'One-time code issued', 'signin.complete': 'Signed in', 'session.signout': 'Signed out', 'session.end': 'Ended someone’s sessions',
  'browser.register': 'Browser asked for access', 'browser.approve': 'Approved a browser', 'browser.revoke': 'Removed a browser', 'network.approve': 'Approved a network', 'network.remove': 'Removed a network', 'account.on': 'Switched an account on', 'account.off': 'Switched an account off',
  'request.check': 'Request check', 'callback.receive': 'Provider message check', 'shift.change': 'Changed a shift', 'alert.resolve': 'Handled an alert', 'audit.view': 'Opened the activity log', 'business.view': 'Opened the business page', 'workspace.open': 'Workspace created', 'demo.clock': 'Moved the test clock',
};
export const actionName = (code: string) => ACTIONS[code] ?? code.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());

const REASONS: Record<string, string> = {
  not_allowed: 'the role does not allow it', idle: 'nobody was at the screen', not_available: 'outside their students', outside_scope: 'outside their students', wrong_details: 'wrong details', browser_not_registered: 'browser not registered', browser_not_assigned: 'browser belongs to someone else', browser_revoked: 'browser was removed', network_not_approved: 'network not approved', network: 'network not approved',
  request_repeated: 'the same request was sent twice', browser_proof_missing: 'no signature', browser_proof_mismatch: 'signature did not match the request', browser_proof_invalid: 'signature was not valid', browser_proof_stale: 'signature was too old',
  permission_withdrawn: 'permission was withdrawn', reassigned: 'student had moved', contact_changed: 'contact had changed', student_closed: 'student was closed', sender_off: 'sender’s account was off', share_not_agreed: 'no permission to share', contact_in_text: 'text held a contact detail', no_permission: 'channel not permitted', demo_workspace: 'test workspace',
  bad_signature: 'signature was not valid', unknown_sender: 'number not known', held_shared_number: 'number shared by two students', slow_down: 'too many in a short time', moved: 'student had moved', wrong_code: 'wrong code', no_valid_code: 'no valid code',
};
export const reasonName = (code: string | null) => (code ? (REASONS[code] ?? code.replace(/_/g, ' ')) : '');

/** Groups for the filter. Each value is the start of an action's code. */
export const ACTION_GROUPS: Array<[string, string]> = [['', 'Everything'], ['student.view', 'Records opened'], ['message.', 'Messages'], ['permission.', 'Contact permission'], ['share.', 'University sharing'], ['signin.', 'Sign-ins'], ['browser.', 'Browsers'], ['student.export', 'Export attempts'], ['contact.reveal', 'Phone number requests'], ['request.', 'Refused requests']];
