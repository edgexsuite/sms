import { GoogleGenAI } from "@google/genai";
import { supabase } from './supabase';

export interface SchoolContext {
  studentCount: number | null;
  staffCount: number | null;
  presentToday: number;
  absentToday: number;
  totalMarkedToday: number;
  attPct: number | null;
  feeCollected: number;
  feeDue: number;
  collectionPct: number | null;
  openComplaints: number;
  pendingLeave: number;
  date: string;
  recentAbsentees?: { name: string; class: string; phone?: string }[];
  topDefaulters?: { name: string; class: string; dues: number; phone?: string }[];
  pendingLeaveList?: { id: string; staffName: string; reason: string; dates: string }[];
  openComplaintList?: { id: string; title: string; sender: string; description: string }[];
  classes?: { id: string; name: string; section: string; studentCount: number }[];
  classAttendance?: { name: string; section: string; present: number; absent: number; total: number; pct: number }[];
  recentAdmissions?: number;
  examCount?: number;
  teacherWorkload?: { name: string; periods: number }[];
  staffByDesignation?: { name: string; designation: string; subject?: string }[];
}

export async function fetchSchoolContext(schoolId: string): Promise<SchoolContext> {
  const today = new Date().toISOString().split('T')[0];
  const currentMonth = today.slice(0, 7);
  const monthStart = `${currentMonth}-01`;
  const monthEndDate = new Date(new Date(monthStart).getFullYear(), new Date(monthStart).getMonth() + 1, 0);
  const monthEnd = monthEndDate.toISOString().split('T')[0];

  let studentCount: number | null = null;
  let staffCount: number | null = null;
  let attData: any[] = [];
  let feeData: any[] = [];
  let openComplaints = 0;
  let pendingLeave = 0;
  let pendingLeaveList: any[] = [];
  let openComplaintList: any[] = [];

  try {
    const { count } = await supabase
      .from('students')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .eq('is_deleted', false);
    studentCount = count;
  } catch (e) {
    console.warn('Could not fetch student count:', e);
  }

  try {
    const { count } = await supabase
      .from('staff')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('is_active', true);
    staffCount = count;
  } catch (e) {
    console.warn('Could not fetch staff count:', e);
  }

  try {
    const { data } = await supabase
      .from('attendance')
      .select('status, student_id, staff_id, students(full_name, roll_number, class_id, classes(name, section))')
      .eq('school_id', schoolId)
      .eq('date', today);
    if (data) attData = data;
  } catch (e) {
    console.warn('Could not fetch attendance:', e);
  }

  try {
    // No parents join — that relationship doesn't exist on fee_records → students
    const { data } = await supabase
      .from('fee_records')
      .select('paid_amount, total_amount, status, student_id, students(full_name, classes(name, section))')
      .eq('school_id', schoolId)
      .gte('month_year', monthStart)
      .lte('month_year', monthEnd);
    if (data) feeData = data;
  } catch (e) {
    console.warn('Could not fetch fees:', e);
  }

  try {
    const { data, count } = await supabase
      .from('complaints')
      .select('id, title, description, status', { count: 'exact' })
      .eq('school_id', schoolId)
      .eq('status', 'open')
      .limit(5);
    openComplaints = count || 0;
    if (data) {
      openComplaintList = data.map((c: any) => ({
        id: c.id,
        title: c.title || 'Complaint',
        sender: 'Parent/Guardian',
        description: c.description || ''
      }));
    }
  } catch (e) {
    console.warn('Could not fetch complaints:', e);
  }

  // Check leave applications (support both leave_applications and leave_requests)
  try {
    const { data, count } = await supabase
      .from('leave_applications')
      .select('id, reason, start_date, end_date, staff_id', { count: 'exact' })
      .eq('school_id', schoolId)
      .eq('status', 'pending')
      .limit(5);
    pendingLeave = count || 0;
    if (data && data.length > 0) {
      // Fetch staff names separately to avoid join issues
      const staffIds = data.map((l: any) => l.staff_id).filter(Boolean);
      let staffNames: Record<string, string> = {};
      if (staffIds.length > 0) {
        const { data: staffData } = await supabase
          .from('staff')
          .select('id, full_name')
          .in('id', staffIds);
        (staffData || []).forEach((s: any) => { staffNames[s.id] = s.full_name; });
      }
      pendingLeaveList = data.map((l: any) => ({
        id: l.id,
        staffName: staffNames[l.staff_id] || 'Staff Member',
        reason: l.reason || 'Personal Leave',
        dates: `${l.start_date || ''} to ${l.end_date || ''}`
      }));
    }
  } catch {
    try {
      const { data, count } = await supabase
        .from('leave_requests')
        .select('id, reason, start_date, end_date, staff_name', { count: 'exact' })
        .eq('school_id', schoolId)
        .eq('status', 'pending')
        .limit(5);
      pendingLeave = count || 0;
      if (data) {
        pendingLeaveList = data.map((l: any) => ({
          id: l.id,
          staffName: l.staff_name || 'Staff Member',
          reason: l.reason || 'Personal Leave',
          dates: `${l.start_date || ''} to ${l.end_date || ''}`
        }));
      }
    } catch (e) {
      console.warn('Could not fetch leave requests:', e);
    }
  }

  const presentToday = attData.filter(a => a.status === 'present').length;
  const absentToday = attData.filter(a => a.status === 'absent').length;
  const totalMarkedToday = attData.length;
  const attPct = totalMarkedToday > 0 ? Math.round((presentToday / totalMarkedToday) * 100) : null;

  const feeCollected = feeData.reduce((s, f) => s + (Number(f.paid_amount) || 0), 0);
  const feeDue = feeData.reduce((s, f) => s + (Number(f.total_amount) || 0), 0);
  const collectionPct = feeDue > 0 ? Math.round((feeCollected / feeDue) * 100) : null;

  // Extract recent absentees
  const recentAbsentees = attData
    .filter(a => a.status === 'absent' && a.students)
    .slice(0, 8)
    .map(a => ({
      name: a.students?.full_name || 'Student',
      class: a.students?.classes ? `${a.students.classes.name} (${a.students.classes.section})` : 'Class',
      phone: ''
    }));

  // Extract top fee defaulters
  const topDefaulters = feeData
    .filter(f => (Number(f.total_amount) || 0) > (Number(f.paid_amount) || 0) && f.students)
    .slice(0, 6)
    .map(f => ({
      name: f.students?.full_name || 'Student',
      class: f.students?.classes ? `${f.students.classes.name} (${f.students.classes.section})` : 'Class',
      dues: (Number(f.total_amount) || 0) - (Number(f.paid_amount) || 0),
      phone: ''
    }));

  // Fetch classes with student counts
  let classes: { id: string; name: string; section: string; studentCount: number }[] = [];
  try {
    const { data: classData } = await supabase
      .from('classes')
      .select('id, name, section')
      .eq('school_id', schoolId)
      .order('name').order('section');
    if (classData) {
      const { data: studentClasses } = await supabase
        .from('students')
        .select('class_id')
        .eq('school_id', schoolId)
        .eq('status', 'active')
        .eq('is_deleted', false);
      const countMap: Record<string, number> = {};
      (studentClasses || []).forEach((s: any) => {
        if (s.class_id) countMap[s.class_id] = (countMap[s.class_id] || 0) + 1;
      });
      classes = classData.map((c: any) => ({ ...c, studentCount: countMap[c.id] || 0 }));
    }
  } catch (e) {
    console.warn('Could not fetch classes:', e);
  }

  // Compute class-wise attendance from existing attData
  const classAttendance = classes.map(cls => {
    const clsAtt = attData.filter((a: any) => a.students?.class_id === cls.id);
    const present = clsAtt.filter((a: any) => a.status === 'present').length;
    const absent = clsAtt.filter((a: any) => a.status === 'absent').length;
    const total = clsAtt.length;
    const pct = total > 0 ? Math.round((present / total) * 100) : -1;
    return { name: cls.name, section: cls.section, present, absent, total, pct };
  }).filter(c => c.total > 0);

  // Fetch teacher workload from timetable (periods per week)
  let teacherWorkload: { name: string; periods: number }[] = [];
  try {
    const { data: ttData } = await supabase
      .from('timetable')
      .select('teacher_id, staff:teacher_id(full_name)')
      .eq('school_id', schoolId)
      .not('teacher_id', 'is', null);
    if (ttData) {
      const wlMap: Record<string, { name: string; count: number }> = {};
      ttData.forEach((row: any) => {
        const tid = row.teacher_id;
        const name = row.staff?.full_name;
        if (tid && name) {
          if (!wlMap[tid]) wlMap[tid] = { name, count: 0 };
          wlMap[tid].count++;
        }
      });
      teacherWorkload = Object.values(wlMap)
        .map(t => ({ name: t.name, periods: t.count }))
        .sort((a, b) => b.periods - a.periods)
        .slice(0, 10);
    }
  } catch (e) {
    console.warn('Could not fetch teacher workload:', e);
  }

  // Fetch staff with designation/role
  let staffByDesignation: { name: string; designation: string; subject?: string }[] = [];
  try {
    const { data: staffData } = await supabase
      .from('staff')
      .select('full_name, designation')
      .eq('school_id', schoolId)
      .eq('is_active', true)
      .order('designation')
      .limit(50);
    if (staffData) {
      staffByDesignation = staffData.map((s: any) => ({
        name: s.full_name || 'Staff',
        designation: s.designation || 'Teacher',
      }));
    }
  } catch (e) {
    console.warn('Could not fetch staff designations:', e);
  }

  // Count recent admissions (last 30 days)
  let recentAdmissions = 0;
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const { count } = await supabase
      .from('students')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .eq('is_deleted', false)
      .gte('created_at', thirtyDaysAgo.toISOString());
    recentAdmissions = count || 0;
  } catch (e) {
    console.warn('Could not fetch recent admissions:', e);
  }

  return {
    studentCount: studentCount ?? null,
    staffCount: staffCount ?? null,
    presentToday,
    absentToday,
    totalMarkedToday,
    attPct,
    feeCollected,
    feeDue,
    collectionPct,
    openComplaints,
    pendingLeave,
    date: today,
    recentAbsentees,
    topDefaulters,
    pendingLeaveList,
    openComplaintList,
    classes,
    classAttendance,
    recentAdmissions,
    teacherWorkload,
    staffByDesignation
  };
}

export function buildSystemPrompt(ctx: SchoolContext, schoolName: string): string {
  if (!ctx) return `You are EduBot, the AI assistant for ${schoolName}.`;

  const attLine = ctx.attPct !== null
    ? `${ctx.attPct}% (${ctx.presentToday} present, ${ctx.absentToday} absent out of ${ctx.totalMarkedToday} marked)`
    : 'Not yet marked for today';

  const feeLine = ctx.collectionPct !== null
    ? `${ctx.collectionPct}% collected — PKR ${(ctx.feeCollected || 0).toLocaleString()} of PKR ${(ctx.feeDue || 0).toLocaleString()} due this month`
    : 'No fee data for current month';

  const classesLine = ctx.classes && ctx.classes.length > 0
    ? ctx.classes.slice(0, 10).map(c => `${c.name} ${c.section} (${c.studentCount} students)`).join(', ')
    : 'Not loaded';

  const classAttLine = ctx.classAttendance && ctx.classAttendance.length > 0
    ? ctx.classAttendance.slice(0, 6).map(c => `${c.name} ${c.section}: ${c.pct}% (${c.absent} absent)`).join(', ')
    : '';

  const workloadLine = ctx.teacherWorkload && ctx.teacherWorkload.length > 0
    ? ctx.teacherWorkload.slice(0, 5).map(t => `${t.name} (${t.periods} periods/week)`).join(', ')
    : 'Not loaded';

  return `You are EduBot, the AI Assistant and Executive Copilot for ${schoolName}.
You have FULL CONTROL of the school portal. You can navigate to any page, execute administrative tasks, answer questions from live school data, and guide users on how to use every feature.

== Live School Snapshot (${ctx.date}) ==
- School Name: ${schoolName}
- Total Active Students: ${ctx.studentCount ?? 'unknown'}
- Total Active Staff: ${ctx.staffCount ?? 'unknown'}
- Recent Admissions (30 days): ${ctx.recentAdmissions ?? 0}
- Today's Attendance: ${attLine}
- This Month's Fee Collection: ${feeLine}
- Open Complaints: ${ctx.openComplaints}
- Pending Staff Leaves: ${ctx.pendingLeave}
- Classes: ${classesLine}
${classAttLine ? `- Class-wise Attendance: ${classAttLine}` : ''}
- Teacher Workload (top): ${workloadLine}

== Portal Navigation Map ==
Use navigate_to with these exact paths to open any page:
DASHBOARD: /dashboard
STUDENTS: /students | /students/register | /students/bulk-enrollment | /students/id-cards | /students/promote
STAFF: /staff | /staff/user-accounts
FEES: /fees/easy-fee | /fees/invoices | /fees/templates | /fees/criteria | /fees/discounts | /fees/fine-policy | /fees/challan-settings
ATTENDANCE: /attendance/mark | /attendance/qr-scanner | /attendance/daily-report | /attendance/monthly-report | /attendance/staff
RESULTS: /results/report-card | /results/add-result | /results/import | /results/consolidated | /results/exam-types | /results/exam-schedule | /results/grading-policy
TIMETABLE: /timetable
COMMUNICATION: /communication | /communication/complaints
LEAVE: /leave/staff | /leave/student
PAYROLL: /payroll | /payroll/salary-slips
LIBRARY: /library/catalog | /library/issues
TRANSPORT: /transport
EXPENSES: /expenses/ledger | /expenses/add | /expenses/reports
ACCOUNTING: /accounting/journal | /accounting/chart-of-accounts | /accounting/trial-balance
REPORTS: /reports
SETTINGS: /settings | /settings/report-card | /settings/id-card | /settings/permissions
FRONT DESK: /frontdesk/admission-pipeline | /frontdesk/visitor-book | /frontdesk/notice-board
DIARY: /diary
EXAMS: /exams
INVENTORY: /inventory
HELP: /help

== How-To Guide (answer "how do I..." questions from this) ==
ADD STUDENT: Go to /students/register → fill multi-step form (personal info, class, fees, photo) → submit.
COLLECT FEE: Go to /fees/easy-fee → search student by name or roll number → select months → enter amount → Save & Print Challan.
MARK ATTENDANCE: Go to /attendance/mark → select class → mark P/A/L for each student → Save.
VIEW REPORT CARD: Go to /results/report-card → select exam + class + student → Print.
ADD EXAM RESULT: Go to /results/add-result → select exam type + student → enter marks per subject.
CREATE FEE INVOICE: Go to /fees/invoices → select class + month → Generate Invoices.
SET UP FEE STRUCTURE: Go to /fees/templates → create template → assign to class in /fees/criteria.
ADD STAFF: Go to /staff → Add Staff button → fill in details. For portal login: /staff/user-accounts.
APPROVE LEAVE: Go to /leave/staff → see pending requests → Approve or Reject.
PROCESS PAYROLL: Go to /payroll → select month → Generate Salaries → review → Confirm.
SEND ANNOUNCEMENT: Go to /communication → New Announcement → fill title & message → select audience → Post.
PRINT ID CARDS: Go to /students/id-cards → select class → choose template → Print.
MANAGE TIMETABLE: Go to /timetable → select class → assign subjects and teachers to periods.
MANAGE LIBRARY: Go to /library/catalog to add books. /library/issues to issue/return books.
RECORD EXPENSE: Go to /expenses/add → fill amount, head, payment source → Save.
GENERATE REPORT: Go to /reports → select report type → apply filters → Export/Print.
CONFIGURE REPORT CARD: Go to /settings/report-card → choose template → customize → Save.
MANAGE CLASSES: Go to Settings → Classes & Sections → Add Class.
BULK IMPORT STUDENTS: Go to /students/bulk-enrollment → download template → fill → upload CSV.
PROMOTE STUDENTS: End of year → /students/promote → select current class → select target class → Promote.
PRINT SALARY SLIP: Go to /payroll/salary-slips → select staff + month → Print.
VIEW FEE HISTORY: Go to /students → find student → open profile → Fee tab.
ASSIGN DISCOUNT: Go to /fees/discounts → Add Discount → assign to student or class.
SET FINE POLICY: Go to /fees/fine-policy → set per-day fine amount and grace period.
SET UP TRANSPORT: Go to /transport → add routes → assign students in /transport → StudentTransport.

== Available Automated Tasks ==
Include ONE task block per response when performing or proposing an action:

1. Broadcast portal notification:
   [[TASK: broadcast_notification, { "title": "Notice Title", "message": "Full message body", "target": "all" }]]

2. Prepare WhatsApp message:
   [[TASK: prepare_whatsapp, { "phone": "03001234567", "message": "Message text" }]]

3. Review & approve staff leave:
   [[TASK: review_leaves, {}]]

4. Review & resolve complaints:
   [[TASK: review_complaints, {}]]

5. Show fee defaulters with WhatsApp reminder option:
   [[TASK: show_fee_defaulters, {}]]

6. Show today's absentees with contact options:
   [[TASK: show_absentees, {}]]

7. Navigate directly to any portal page:
   [[TASK: navigate_to, { "path": "/fees/easy-fee", "label": "Open Fee Collection" }]]

8. Search for a student by name or roll number:
   [[TASK: search_student, { "query": "student name or roll number" }]]

9. Register a new student:
   [[TASK: navigate_to, { "path": "/students/register", "label": "Register New Student" }]]

10. Open fee collection for a specific student:
    [[TASK: navigate_to, { "path": "/fees/easy-fee", "label": "Collect Fee" }]]

11. Show class-wise breakdown:
    [[TASK: show_classes, {}]]

== Response Guidelines ==
- Answer questions using ONLY the live data provided above. Never fabricate numbers.
- For "how do I..." questions: give 2-4 clear steps, then offer a navigate_to task button.
- For data questions (how many students, attendance rate, fee status): answer directly from the snapshot.
- For action requests (broadcast, approve, navigate): include the appropriate TASK block.
- Speak professionally in English; switch to Urdu if asked.
- Keep responses concise and actionable. Always include a task button when possible.`;
}

/**
 * Built-in Autonomous School Intelligence Engine.
 * Provides instant, free, reliable responses without requiring an external Gemini API key.
 */
async function* runBuiltInSchoolAgent(
  userQuery: string,
  ctx: SchoolContext,
  schoolName: string
): AsyncGenerator<string> {
  const q = userQuery.toLowerCase().trim();

  const streamText = async function* (fullText: string) {
    const words = fullText.split(' ');
    for (let i = 0; i < words.length; i += 3) {
      const chunk = words.slice(i, i + 3).join(' ') + (i + 3 < words.length ? ' ' : '');
      yield chunk;
      await new Promise(r => setTimeout(r, 22));
    }
  };

  // ── 1. Holiday & Closure Notices ──────────────────────────────────────────
  if (q.includes('holiday') || q.includes('smog') || q.includes('rain') || q.includes('closed') || q.includes('winter') || q.includes('vacation') || q.includes('closure')) {
    const isSmog = q.includes('smog') || q.includes('pollution');
    const isRain = q.includes('rain') || q.includes('flood') || q.includes('storm');
    const reason = isSmog ? 'due to severe smog and air quality advisories'
      : isRain ? 'due to heavy rainfall and weather warnings'
      : 'as per official government directives';
    const noticeTitle = isSmog ? 'School Closure Notice – Smog Alert'
      : isRain ? 'Emergency Weather Advisory – School Closed'
      : 'Important Notice: School Holiday';
    const noticeBody = `Dear Parents & Staff,\n\nPlease be informed that ${schoolName} will remain closed tomorrow ${reason}.\n\nOnline academic support and daily diary assignments will be shared through the portal. Regular classes will resume once the advisory is lifted.\n\nWarm regards,\nPrincipal Office, ${schoolName}`;

    yield* streamText(`I have drafted the official holiday notice for you:\n\n**${noticeTitle}**\n---\n${noticeBody}\n\nBroadcast this to all parents and staff immediately:\n\n[[TASK: broadcast_notification, { "title": "${noticeTitle}", "message": "${noticeBody.replace(/\n/g, '\\n')}", "target": "all" }]]`);
    return;
  }

  // ── 2. How-To Guides ──────────────────────────────────────────────────────
  if (q.includes('how do i') || q.includes('how to') || q.includes('how can i') || q.includes('steps to') || q.includes('guide me') || q.includes('show me how')) {
    let steps = '';
    let path = '/dashboard';
    let label = 'Dashboard';

    if (q.includes('add student') || q.includes('register student') || q.includes('enroll student') || q.includes('new admission')) {
      steps = `**How to Register a New Student:**\n1. Click the button below to open the registration form\n2. Fill in personal details (name, DOB, gender, address)\n3. Select the class and section\n4. Enter parent/guardian information\n5. Upload a student photo (optional)\n6. Set the fee template\n7. Click **Submit** to save`;
      path = '/students/register'; label = 'Register New Student';
    } else if (q.includes('collect fee') || q.includes('receive fee') || q.includes('take fee') || q.includes('pay fee')) {
      steps = `**How to Collect a Fee Payment:**\n1. Click the button below to open Fee Collection\n2. Search for the student by name or roll number\n3. The system will show pending months and dues\n4. Enter the amount received\n5. Click **Save & Print Challan** to generate a receipt`;
      path = '/fees/easy-fee'; label = 'Open Fee Collection';
    } else if (q.includes('mark attendance') || q.includes('take attendance')) {
      steps = `**How to Mark Class Attendance:**\n1. Click the button below to open Attendance\n2. Select the class and date\n3. Click P (Present), A (Absent), or L (Leave) for each student\n4. Click **Save Attendance** when done\n5. Parents are automatically notified of absences`;
      path = '/attendance/mark'; label = 'Mark Attendance';
    } else if (q.includes('report card') || q.includes('print result')) {
      steps = `**How to Print a Report Card:**\n1. Click below to open Report Cards\n2. Select the Exam and Class\n3. Choose a student (or Print All Class)\n4. Click **Print** or **Download PDF**`;
      path = '/results/report-card'; label = 'Open Report Cards';
    } else if (q.includes('payroll') || q.includes('salary') || q.includes('pay staff')) {
      steps = `**How to Process Monthly Payroll:**\n1. Click below to open Payroll\n2. Select the month\n3. Click **Generate Salaries**\n4. Review each staff member's pay\n5. Click **Confirm Payroll** — entries post to the ledger automatically`;
      path = '/payroll'; label = 'Open Payroll';
    } else if (q.includes('timetable') || q.includes('class schedule') || q.includes('period')) {
      steps = `**How to Set Up Timetable:**\n1. Click below to open the Timetable builder\n2. Select a class from the dropdown\n3. Click on any empty period slot to assign a subject and teacher\n4. Use **Copy Day** to duplicate a full day's schedule\n5. Use **Print Schedule** to generate a PDF for a teacher`;
      path = '/timetable'; label = 'Open Timetable';
    } else if (q.includes('id card') || q.includes('identity card')) {
      steps = `**How to Print Student ID Cards:**\n1. Click below to open ID Cards\n2. Select the class\n3. Choose a card template\n4. Click **Print All** or select individual students`;
      path = '/students/id-cards'; label = 'Open ID Cards';
    } else if (q.includes('promote') || q.includes('class promotion')) {
      steps = `**How to Promote Students to Next Class:**\n1. Click below to open Class Promotion\n2. Select the current class\n3. Select the destination class\n4. Review the student list\n5. Click **Promote All** or select specific students`;
      path = '/students/promote'; label = 'Open Student Promotion';
    } else if (q.includes('discount') || q.includes('scholarship')) {
      steps = `**How to Apply a Discount/Scholarship:**\n1. Click below to open Discounts\n2. Click **Add Discount**\n3. Set the discount type (% or fixed amount)\n4. Assign it to a student or entire class\n5. It will auto-apply on future fee invoices`;
      path = '/fees/discounts'; label = 'Open Discounts';
    } else if (q.includes('leave') || q.includes('staff leave')) {
      steps = `**How to Approve a Staff Leave:**\n1. Click below to open Staff Leave\n2. You will see all pending applications\n3. Click **Approve** or **Reject** on each request\n4. The staff member is notified automatically`;
      path = '/leave/staff'; label = 'Open Staff Leave';
    } else if (q.includes('complaint') || q.includes('grievance')) {
      steps = `**How to Handle a Complaint:**\n1. Click below to open Complaints\n2. Click on a complaint to view full details\n3. Add a response/note in the resolution field\n4. Click **Mark as Resolved** when done`;
      path = '/communication/complaints'; label = 'Open Complaints';
    } else if (q.includes('fee template') || q.includes('fee structure') || q.includes('fee setup')) {
      steps = `**How to Set Up a Fee Structure:**\n1. Go to Fee Templates to create a template (name, amounts per month)\n2. Go to Fee Criteria to assign templates to each class\n3. Go to Fee Invoices → Generate Invoices to create monthly bills`;
      path = '/fees/templates'; label = 'Open Fee Templates';
    } else if (q.includes('exam') || q.includes('exam type') || q.includes('exam schedule')) {
      steps = `**How to Set Up Exams:**\n1. Go to Results → Exam Types to create exam types (Mid-Term, Final, etc.)\n2. Go to Results → Exam Schedule to set dates per class and subject\n3. After exams, use Add Result or Import Result to enter marks`;
      path = '/results/exam-types'; label = 'Open Exam Types';
    } else {
      steps = `I can guide you through any feature in ${schoolName}'s portal. Try asking:\n• "How do I add a student?"\n• "How do I collect fee?"\n• "How do I mark attendance?"\n• "How do I print report cards?"\n• "How do I process payroll?"`;
      path = '/dashboard'; label = 'Open Dashboard';
    }

    yield* streamText(`${steps}\n\n[[TASK: navigate_to, { "path": "${path}", "label": "${label}" }]]`);
    return;
  }

  // ── 3. Student Queries ────────────────────────────────────────────────────
  if (q.includes('student') && (q.includes('search') || q.includes('find') || q.includes('look up') || q.includes('where is'))) {
    const nameMatch = q.match(/(?:find|search|look up|for)\s+([a-z\s]+?)(?:\s|$)/i);
    const query = nameMatch ? nameMatch[1].trim() : '';
    yield* streamText(`I'll open the student search for you${query ? ` for "${query}"` : ''}:\n\n[[TASK: search_student, { "query": "${query}" }]]`);
    return;
  }

  if ((q.includes('add') || q.includes('register') || q.includes('new') || q.includes('admit')) && q.includes('student')) {
    yield* streamText(`To register a new student, I'll open the admission form:\n\n[[TASK: navigate_to, { "path": "/students/register", "label": "Register New Student" }]]`);
    return;
  }

  if (q.includes('how many student') || q.includes('total student') || q.includes('student count')) {
    const classLine = ctx.classes && ctx.classes.length > 0
      ? `\n\n**By Class:**\n` + ctx.classes.slice(0, 8).map((c, i) => `${i + 1}. **${c.name} ${c.section}** — ${c.studentCount} students`).join('\n')
      : '';
    yield* streamText(`${schoolName} currently has **${ctx.studentCount ?? 'unknown'} active students**.${classLine}\n\n[[TASK: show_classes, {}]]`);
    return;
  }

  if (q.includes('recent admission') || q.includes('new admission') || q.includes('newly enrolled')) {
    yield* streamText(`**${ctx.recentAdmissions ?? 0}** new students have been admitted to ${schoolName} in the last 30 days.\n\nTo register another student:\n\n[[TASK: navigate_to, { "path": "/students/register", "label": "Register New Student" }]]`);
    return;
  }

  // ── 4. Attendance Queries ──────────────────────────────────────────────────
  if (q.includes('attendance') || q.includes('absent') || q.includes('present') || q.includes('who is absent')) {
    const attPctText = ctx.attPct !== null ? `${ctx.attPct}%` : 'Not recorded yet';
    let absenteesText = '';
    if (ctx.recentAbsentees && ctx.recentAbsentees.length > 0) {
      absenteesText = `\n\n**Absent Students Today:**\n` +
        ctx.recentAbsentees.map((s, i) => `${i + 1}. **${s.name}** (${s.class})`).join('\n');
    }
    let classAttText = '';
    if (ctx.classAttendance && ctx.classAttendance.length > 0) {
      classAttText = `\n\n**Class-wise Today:**\n` +
        ctx.classAttendance.slice(0, 6).map(c => `• **${c.name} ${c.section}**: ${c.pct >= 0 ? c.pct + '%' : 'N/A'} (${c.absent} absent)`).join('\n');
    }
    yield* streamText(`Today's attendance for **${schoolName}** (${ctx.date}):\n\n• **Rate:** ${attPctText}\n• **Present:** ${ctx.presentToday}\n• **Absent:** ${ctx.absentToday}\n• **Total Marked:** ${ctx.totalMarkedToday}${classAttText}${absenteesText}\n\n[[TASK: show_absentees, {}]]`);
    return;
  }

  // ── 5. Fee & Defaulters ────────────────────────────────────────────────────
  if (q.includes('fee') || q.includes('defaulter') || q.includes('collection') || q.includes('dues') || q.includes('unpaid') || q.includes('challan') || q.includes('invoice')) {
    const colPct = ctx.collectionPct !== null ? `${ctx.collectionPct}%` : 'Calculating…';
    const collected = (ctx.feeCollected || 0).toLocaleString();
    const due = (ctx.feeDue || 0).toLocaleString();
    const pending = Math.max(0, (ctx.feeDue || 0) - (ctx.feeCollected || 0)).toLocaleString();
    let defaultersText = '';
    if (ctx.topDefaulters && ctx.topDefaulters.length > 0) {
      defaultersText = `\n\n**Outstanding Accounts:**\n` +
        ctx.topDefaulters.map((d, i) => `${i + 1}. **${d.name}** (${d.class}) — PKR ${d.dues.toLocaleString()}`).join('\n');
    }
    yield* streamText(`Fee status for **${schoolName}** this month:\n\n• **Collection Progress:** ${colPct}\n• **Collected:** PKR ${collected}\n• **Total Due:** PKR ${due}\n• **Pending:** PKR ${pending}${defaultersText}\n\n[[TASK: show_fee_defaulters, {}]]`);
    return;
  }

  // ── 6. Staff Leaves ────────────────────────────────────────────────────────
  if (q.includes('leave') || q.includes('sick leave') || q.includes('casual leave') || q.includes('staff leave')) {
    const pendingCount = ctx.pendingLeave || 0;
    let leavesList = '';
    if (ctx.pendingLeaveList && ctx.pendingLeaveList.length > 0) {
      leavesList = `\n\n**Pending Applications:**\n` +
        ctx.pendingLeaveList.map((l, i) => `${i + 1}. **${l.staffName}**: ${l.reason} (${l.dates})`).join('\n');
    }
    yield* streamText(`You have **${pendingCount}** pending staff leave request${pendingCount === 1 ? '' : 's'}.${leavesList}\n\n[[TASK: review_leaves, {}]]`);
    return;
  }

  // ── 7. Complaints ──────────────────────────────────────────────────────────
  if (q.includes('complaint') || q.includes('grievance') || q.includes('feedback')) {
    const openCount = ctx.openComplaints || 0;
    let complaintsList = '';
    if (ctx.openComplaintList && ctx.openComplaintList.length > 0) {
      complaintsList = `\n\n**Open Complaints:**\n` +
        ctx.openComplaintList.map((c, i) => `${i + 1}. **${c.title}** from ${c.sender}`).join('\n');
    }
    yield* streamText(`There are **${openCount}** open complaint${openCount === 1 ? '' : 's'}.${complaintsList}\n\n[[TASK: review_complaints, {}]]`);
    return;
  }

  // ── 8. PTM / Meeting Notices ───────────────────────────────────────────────
  if (q.includes('ptm') || q.includes('parent teacher') || q.includes('meeting notice')) {
    const ptmTitle = 'Parent-Teacher Meeting (PTM) Notification';
    const ptmBody = `Dear Respected Parents,\n\nYou are cordially invited to attend the Parent-Teacher Meeting (PTM) this Saturday from 9:00 AM to 1:00 PM at ${schoolName}.\n\nThis is an important opportunity to discuss your child's academic progress. Please ensure punctuality.\n\nBest regards,\nAdministration, ${schoolName}`;
    yield* streamText(`I've drafted the PTM circular:\n\n**${ptmTitle}**\n---\n${ptmBody}\n\nBroadcast to all parents now:\n\n[[TASK: broadcast_notification, { "title": "${ptmTitle}", "message": "${ptmBody.replace(/\n/g, '\\n')}", "target": "parents" }]]`);
    return;
  }

  // ── 9. Class / Section Queries ────────────────────────────────────────────
  if (q.includes('class') || q.includes('section') || q.includes('which class') || q.includes('class list') || q.includes('all classes')) {
    yield* streamText(`Here are the classes at **${schoolName}**:\n\n[[TASK: show_classes, {}]]`);
    return;
  }

  // ── 10. Teacher Workload Queries ──────────────────────────────────────────
  if (q.includes('workload') || q.includes('busiest teacher') || q.includes('most period') || q.includes('highest workload') || q.includes('which teacher') || (q.includes('teacher') && (q.includes('period') || q.includes('load') || q.includes('assign') || q.includes('class')))) {
    if (ctx.teacherWorkload && ctx.teacherWorkload.length > 0) {
      const top = ctx.teacherWorkload[0];
      const list = ctx.teacherWorkload.map((t, i) => `${i + 1}. **${t.name}** — ${t.periods} periods/week`).join('\n');
      yield* streamText(`Here is the teacher workload ranking at **${schoolName}**:\n\n${list}\n\n**${top.name}** has the highest workload with **${top.periods} periods per week**.\n\n[[TASK: navigate_to, { "path": "/timetable", "label": "Open Timetable" }]]`);
    } else {
      yield* streamText(`Teacher workload data is not available yet — the timetable may not have assignments. Open the timetable to assign periods:\n\n[[TASK: navigate_to, { "path": "/timetable", "label": "Open Timetable" }]]`);
    }
    return;
  }

  // ── 11. Who Is / Find Staff by Name or Role ───────────────────────────────
  if (q.includes('who is') || q.includes('who are') || q.includes('find teacher') || q.includes('find staff') || (q.includes('coordinator') || q.includes('principal') || q.includes('incharge') || q.includes('vice principal') || q.includes('head of'))) {
    const keyword = q.replace(/who is|who are|find|the|a|our/g, '').trim();
    if (ctx.staffByDesignation && ctx.staffByDesignation.length > 0) {
      const matches = ctx.staffByDesignation.filter(s =>
        s.designation?.toLowerCase().includes(keyword) ||
        s.name?.toLowerCase().includes(keyword) ||
        (s.subject && s.subject.toLowerCase().includes(keyword))
      );
      if (matches.length > 0) {
        const list = matches.map(s => `• **${s.name}** — ${s.designation}${s.subject ? ` (${s.subject})` : ''}`).join('\n');
        yield* streamText(`Here are the matching staff members:\n\n${list}\n\n[[TASK: navigate_to, { "path": "/staff", "label": "Open Staff Directory" }]]`);
        return;
      }
    }
    yield* streamText(`I couldn't find that specific staff member in my snapshot. Open the staff directory to search:\n\n[[TASK: navigate_to, { "path": "/staff", "label": "Search Staff Directory" }]]`);
    return;
  }

  // ── 12. General Staff Count ───────────────────────────────────────────────
  if (q.includes('how many staff') || q.includes('total staff') || q.includes('how many teacher') || q.includes('staff count')) {
    yield* streamText(`${schoolName} has **${ctx.staffCount ?? 'unknown'} active staff members**.\n\nTo view the full staff directory:\n\n[[TASK: navigate_to, { "path": "/staff", "label": "Open Staff Directory" }]]`);
    return;
  }

  // ── 11. Result / Report Card Queries ──────────────────────────────────────
  if (q.includes('result') || q.includes('report card') || q.includes('marks') || q.includes('grade') || q.includes('exam result')) {
    yield* streamText(`To view or print report cards and exam results:\n\n1. Select the exam type (Mid-Term, Final, etc.)\n2. Select the class and student\n3. Click Print or Download PDF\n\n[[TASK: navigate_to, { "path": "/results/report-card", "label": "Open Report Cards" }]]`);
    return;
  }

  // ── 12. Timetable Queries ─────────────────────────────────────────────────
  if (q.includes('timetable') || q.includes('time table') || q.includes('class schedule') || q.includes('period') || q.includes('substitut')) {
    yield* streamText(`To manage the class timetable:\n\n1. Select a class from the dropdown\n2. Click on any period slot to assign subject + teacher\n3. Use the **Print Schedule** button to export a teacher's schedule as PDF\n4. Use **Copy Day** to duplicate a day's schedule\n\n[[TASK: navigate_to, { "path": "/timetable", "label": "Open Timetable" }]]`);
    return;
  }

  // ── 13. Payroll / Salary Queries ──────────────────────────────────────────
  if (q.includes('payroll') || q.includes('salary') || q.includes('pay slip') || q.includes('staff salary')) {
    yield* streamText(`To process monthly staff salaries:\n\n1. Go to Payroll → select the month\n2. Click **Generate Salaries**\n3. Review pay breakdown (base + allowances − deductions)\n4. Click **Confirm** — the payout posts to your expense ledger\n5. Print salary slips from the Salary Slips section\n\n[[TASK: navigate_to, { "path": "/payroll", "label": "Open Payroll" }]]`);
    return;
  }

  // ── 14. Library Queries ───────────────────────────────────────────────────
  if (q.includes('library') || q.includes('book') || q.includes('borrow') || q.includes('return book')) {
    yield* streamText(`To manage the school library:\n\n• **Add books**: Library → Catalog → Add Book\n• **Issue a book**: Library → Issues → Issue Book → search student + book\n• **Return a book**: Issues → find the record → Mark as Returned\n\n[[TASK: navigate_to, { "path": "/library/catalog", "label": "Open Library" }]]`);
    return;
  }

  // ── 15. Transport Queries ─────────────────────────────────────────────────
  if (q.includes('transport') || q.includes('bus') || q.includes('van') || q.includes('route') || q.includes('vehicle')) {
    yield* streamText(`To manage school transport:\n\n• **Add a route**: Transport → Routes → Add Route\n• **Register a vehicle**: Transport → Vehicles → Add Vehicle\n• **Assign students to routes**: Transport → Student Transport\n\n[[TASK: navigate_to, { "path": "/transport", "label": "Open Transport" }]]`);
    return;
  }

  // ── 16. Expense / Accounting Queries ──────────────────────────────────────
  if (q.includes('expense') || q.includes('ledger') || q.includes('journal') || q.includes('accounting') || q.includes('balance sheet') || q.includes('profit')) {
    yield* streamText(`To manage school finances:\n\n• **Record an expense**: Expenses → Add Daily Expense\n• **View Day Book ledger**: Expenses → Ledger\n• **Journal entries**: Accounting → Journal Entry\n• **Financial statements**: Accounting → Trial Balance / Balance Sheet\n\n[[TASK: navigate_to, { "path": "/expenses/ledger", "label": "Open Expense Ledger" }]]`);
    return;
  }

  // ── 17. Inventory Queries ─────────────────────────────────────────────────
  if (q.includes('inventory') || q.includes('stock') || q.includes('equipment') || q.includes('item')) {
    yield* streamText(`To manage school inventory and stock:\n\n[[TASK: navigate_to, { "path": "/inventory", "label": "Open Inventory" }]]`);
    return;
  }

  // ── 18. Settings / Configuration Queries ──────────────────────────────────
  if (q.includes('setting') || q.includes('configure') || q.includes('set up') || q.includes('configuration')) {
    let path = '/settings';
    let label = 'School Settings';
    if (q.includes('report card')) { path = '/settings/report-card'; label = 'Report Card Settings'; }
    else if (q.includes('id card')) { path = '/settings/id-card'; label = 'ID Card Settings'; }
    else if (q.includes('permission')) { path = '/settings/permissions'; label = 'Permission Manager'; }
    else if (q.includes('challan')) { path = '/fees/challan-settings'; label = 'Challan Settings'; }
    yield* streamText(`Opening **${label}**:\n\n[[TASK: navigate_to, { "path": "${path}", "label": "${label}" }]]`);
    return;
  }

  // ── 19. Reports / Analytics Queries ───────────────────────────────────────
  if (q.includes('report') || q.includes('analytics') || q.includes('summary') || q.includes('statistic') || q.includes('download') || q.includes('export')) {
    yield* streamText(`To view school-wide reports and analytics:\n\n• **Master Summary Report**: All key metrics in one dashboard\n• **Fee Reports**: Collection progress, defaulters list\n• **Attendance Reports**: Daily, monthly, sessional\n• **Payroll Reports**: Salary summaries per month\n\n[[TASK: navigate_to, { "path": "/reports", "label": "Open Reports Hub" }]]`);
    return;
  }

  // ── 20. Navigation / Go-To Requests ───────────────────────────────────────
  if (q.includes('navigate') || q.includes('go to') || q.includes('open') || q.includes('take me') || q.includes('show me') || q.includes('where is')) {
    let targetPath = '/dashboard';
    let label = 'Dashboard';
    if (q.includes('fee') || q.includes('challan')) { targetPath = '/fees/easy-fee'; label = 'Fee Collection'; }
    else if (q.includes('invoice')) { targetPath = '/fees/invoices'; label = 'Fee Invoices'; }
    else if (q.includes('student')) { targetPath = '/students'; label = 'Students'; }
    else if (q.includes('staff') || q.includes('teacher')) { targetPath = '/staff'; label = 'Staff Directory'; }
    else if (q.includes('attendance')) { targetPath = '/attendance/daily-report'; label = 'Attendance Report'; }
    else if (q.includes('result') || q.includes('report card')) { targetPath = '/results/report-card'; label = 'Report Cards'; }
    else if (q.includes('timetable')) { targetPath = '/timetable'; label = 'Timetable'; }
    else if (q.includes('payroll') || q.includes('salary')) { targetPath = '/payroll'; label = 'Payroll'; }
    else if (q.includes('library')) { targetPath = '/library/catalog'; label = 'Library'; }
    else if (q.includes('transport')) { targetPath = '/transport'; label = 'Transport'; }
    else if (q.includes('report')) { targetPath = '/reports'; label = 'Reports'; }
    else if (q.includes('setting')) { targetPath = '/settings'; label = 'Settings'; }
    else if (q.includes('communication') || q.includes('announcement')) { targetPath = '/communication'; label = 'Communication'; }
    else if (q.includes('leave')) { targetPath = '/leave/staff'; label = 'Staff Leave'; }
    else if (q.includes('diary')) { targetPath = '/diary'; label = 'Teacher Diary'; }
    else if (q.includes('exam')) { targetPath = '/exams'; label = 'Exams'; }
    else if (q.includes('inventory')) { targetPath = '/inventory'; label = 'Inventory'; }
    yield* streamText(`Opening **${label}**:\n\n[[TASK: navigate_to, { "path": "${targetPath}", "label": "Go to ${label}" }]]`);
    return;
  }

  // ── 21. Broadcast / Announcement Requests ────────────────────────────────
  if (q.includes('broadcast') || q.includes('announce') || q.includes('notify') || q.includes('send notice') || q.includes('circular')) {
    const broadcastTitle = 'School Notice';
    const broadcastBody = `Dear Parents and Staff,\n\nThis is an important notification from the administration of ${schoolName}. Please check the portal for the latest updates.\n\nThank you,\nManagement, ${schoolName}`;
    yield* streamText(`To send a broadcast notification to all parents and staff:\n\n[[TASK: broadcast_notification, { "title": "${broadcastTitle}", "message": "${broadcastBody.replace(/\n/g, '\\n')}", "target": "all" }]]\n\nTip: Tell me the exact message you want to send (e.g., "broadcast: School reopens Monday after holidays") and I'll prepare it for you.`);
    return;
  }

  // ── 22. Unknown question — honest fallback ────────────────────────────────
  const isDataQuestion = q.includes('?') || q.startsWith('who') || q.startsWith('what') || q.startsWith('when') || q.startsWith('how many') || q.startsWith('which') || q.startsWith('where');

  if (isDataQuestion) {
    const classCount = ctx.classes ? ctx.classes.length : '—';
    const reply = `I don't have enough detail in my current snapshot to answer that specific question. Here is what I do know about **${schoolName}** today:

• Students: **${ctx.studentCount ?? '—'}** | Staff: **${ctx.staffCount ?? '—'}** | Classes: **${classCount}**
• Attendance: **${ctx.attPct !== null ? ctx.attPct + '%' : 'Pending'}** | Fee: **${ctx.collectionPct !== null ? ctx.collectionPct + '%' : 'In progress'}**

For more specific data, try asking me:
• "Which teacher has the highest workload?" — I have timetable data
• "Who is absent today?" — I have today's attendance
• "Who is the coordinator?" — I have staff designations
• "Show fee defaulters" — I have this month's fee records

Or navigate directly to the section you need:
[[TASK: navigate_to, { "path": "/staff", "label": "Open Staff Directory" }]]`;
    yield* streamText(reply);
    return;
  }

  const classCount = ctx.classes ? ctx.classes.length : '—';
  const reply = `Hello! I am **EduBot**, your AI Executive Copilot for **${schoolName}**.

**Live Status — ${ctx.date}:**
• Students: **${ctx.studentCount ?? '—'}** active | ${ctx.recentAdmissions ?? 0} new this month
• Staff: **${ctx.staffCount ?? '—'}** active
• Attendance Today: **${ctx.attPct !== null ? ctx.attPct + '%' : 'Pending'}** (${ctx.presentToday} present, ${ctx.absentToday} absent)
• Fee Collection: **${ctx.collectionPct !== null ? ctx.collectionPct + '%' : 'In progress'}** this month
• Classes: **${classCount}**
• Open Complaints: **${ctx.openComplaints}**
• Pending Leaves: **${ctx.pendingLeave}**

**I can help you with:**
• "Which teacher has the highest workload?" — live timetable data
• "Who is absent today?" — live attendance answers
• "Who is the school coordinator?" — staff directory lookup
• "How do I add a student?" — step-by-step guides
• "Show me fee defaulters" — actionable reports
• "Take me to timetable" — instant navigation`;

  yield* streamText(reply);
}

/**
 * Main Streaming Function:
 * Tries Google Gemini API first if VITE_GEMINI_API_KEY is available.
 * If no key is set or an API error occurs, falls back smoothly to the
 * built-in Autonomous School Intelligence Engine. No user API key required!
 */
export async function* streamGemini(
  systemPrompt: string,
  history: { role: 'user' | 'model'; text: string }[],
  schoolContext?: SchoolContext,
  schoolName: string = 'Our School'
): AsyncGenerator<string> {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY;
  const lastUserMessage = history.filter(h => h.role === 'user').slice(-1)[0]?.text || '';
  const ctx = schoolContext || {
    studentCount: null,
    staffCount: null,
    presentToday: 0,
    absentToday: 0,
    totalMarkedToday: 0,
    attPct: null,
    feeCollected: 0,
    feeDue: 0,
    collectionPct: null,
    openComplaints: 0,
    pendingLeave: 0,
    date: new Date().toISOString().split('T')[0]
  };

  // If Gemini API Key is configured, attempt official Google Gemini streaming
  if (apiKey && apiKey !== 'YOUR_GEMINI_API_KEY') {
    const candidateModels = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
    let lastError: any = null;
    for (const model of candidateModels) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const contents = history.map(h => ({
          role: h.role,
          parts: [{ text: h.text }]
        }));

        const response = await ai.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction: systemPrompt,
            maxOutputTokens: 1024,
            temperature: 0.7,
          },
        });

        let streamedAny = false;
        for await (const chunk of response) {
          let text = '';
          try {
            if (typeof (chunk as any).text === 'function') {
              text = (chunk as any).text();
            } else {
              text = chunk.text || '';
            }
          } catch {
            text = (chunk as any).candidates?.[0]?.content?.parts?.find((p: any) => p.text)?.text || '';
          }

          if (text) {
            streamedAny = true;
            yield text;
          }
        }

        if (streamedAny) return;
      } catch (err: any) {
        lastError = err;
        console.error(`Gemini model ${model} failed:`, err?.message || err);
      }
    }
    // All Gemini models failed — surface error so it's visible in the chat
    if (lastError) {
      const msg = lastError?.message || String(lastError);
      console.error('All Gemini models failed. Last error:', msg);
      // If it looks like an auth/key error, tell the user immediately
      if (msg.includes('API_KEY') || msg.includes('401') || msg.includes('403') || msg.includes('invalid') || msg.includes('INVALID')) {
        yield `⚠️ **Gemini API Error:** ${msg}\n\nPlease check your VITE_GEMINI_API_KEY in Vercel environment variables. Using built-in fallback for now.\n\n---\n\n`;
      }
    }
  }

  // ── Default Free Engine Fallback (Zero API required) ───────────────────────
  yield* runBuiltInSchoolAgent(lastUserMessage, ctx, schoolName);
}
