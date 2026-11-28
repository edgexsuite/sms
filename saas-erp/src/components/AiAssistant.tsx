import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Sparkles, X, Send, Bot, User, Maximize2, Minimize2,
  RefreshCw, MessageSquare, Brain, Zap, Activity,
  AlertCircle, Phone, ArrowUpRight, Copy, Check,
  Share2, Shield, Users, Receipt, Clock, Trash2, GraduationCap
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { streamGemini, fetchSchoolContext, buildSystemPrompt, SchoolContext } from '../lib/gemini';
import { cn } from '../lib/utils';
import { supabase } from '../lib/supabase';

interface Message {
  role: 'user' | 'model';
  text: string;
}

// Renders **bold** inline markdown
const fmtText = (text: string): React.ReactNode => {
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return <>{segments.map((s, i) =>
    s.startsWith('**') && s.endsWith('**')
      ? <strong key={i} className="font-semibold">{s.slice(2, -2)}</strong>
      : s
  )}</>;
};

// Quick actions shown on empty state
const QUICK_ACTIONS = [
  { icon: '📊', label: 'Attendance', query: "Who is absent today? Show today's attendance summary with class breakdown" },
  { icon: '💳', label: 'Fees', query: 'Show current fee collection status and top unpaid accounts' },
  { icon: '🏫', label: 'Classes', query: 'Show all classes and student counts' },
  { icon: '📢', label: 'Broadcast', query: 'Draft a school notice and prepare a broadcast' },
  { icon: '📝', label: 'Staff Leaves', query: 'Show pending staff leave applications' },
  { icon: '❓', label: 'Help', query: 'What can you help me with? List your capabilities' },
];

export default function AiAssistant() {
  const { userRole, schoolInfo } = useAuth();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const saved = sessionStorage.getItem('edubot_chat_history');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [schoolContext, setSchoolContext] = useState<SchoolContext | null>(null);
  const [taskFeedback, setTaskFeedback] = useState<string | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const isAuthorized = userRole && ['admin', 'director', 'principal', 'vice_principal', 'accountant', 'coordinator'].some(r =>
    userRole.role?.toLowerCase().includes(r)
  );

  useEffect(() => {
    if (!isOpen || !scrollRef.current) return;
    // small delay so the open animation doesn't fight the scroll
    const id = setTimeout(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }, 60);
    return () => clearTimeout(id);
  }, [messages, isLoading, isOpen]);

  useEffect(() => {
    try {
      sessionStorage.setItem('edubot_chat_history', JSON.stringify(messages));
    } catch {}
  }, [messages]);

  useEffect(() => {
    const handleToggle = () => setIsOpen(prev => !prev);
    window.addEventListener('toggle-ai-assistant', handleToggle);
    return () => window.removeEventListener('toggle-ai-assistant', handleToggle);
  }, []);

  useEffect(() => {
    if (isOpen && userRole?.school_id) {
      loadContext();
    }
  }, [isOpen, userRole?.school_id]);

  const loadContext = async () => {
    if (!userRole?.school_id) return;
    try {
      const ctx = await fetchSchoolContext(userRole.school_id);
      setSchoolContext(ctx);
    } catch (err) {
      console.warn('Failed to load AI context:', err);
    }
  };

  const handleSend = async (customPrompt?: string) => {
    const query = (customPrompt || input).trim();
    if (!query || isLoading) return;

    setInput('');
    const newMessages: Message[] = [...messages, { role: 'user', text: query }];
    setMessages(newMessages);
    setIsLoading(true);

    try {
      const currentContext = schoolContext || {
        studentCount: null, staffCount: null, presentToday: 0, absentToday: 0,
        totalMarkedToday: 0, attPct: null, feeCollected: 0, feeDue: 0,
        collectionPct: null, openComplaints: 0, pendingLeave: 0, date: new Date().toISOString().split('T')[0]
      };

      const systemPrompt = buildSystemPrompt(currentContext, schoolInfo?.name || 'our school');
      let fullResponse = '';

      setMessages(prev => [...prev, { role: 'model', text: '' }]);

      for await (const chunk of streamGemini(systemPrompt, newMessages, currentContext, schoolInfo?.name || 'our school')) {
        fullResponse += chunk;
        setMessages(prev => {
          const updated = [...prev];
          updated[updated.length - 1].text = fullResponse;
          return updated;
        });
      }
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'model', text: `Note: ${err.message || 'System encountered an issue. Using fallback response.'}` }]);
    } finally {
      setIsLoading(false);
    }
  };

  // ── Task Execution Engine ─────────────────────────────────────────────────
  const executeTask = async (taskName: string, params: any) => {
    try {
      setTaskFeedback('Executing task...');

      if (taskName === 'broadcast_notification') {
        const { error } = await supabase.from('notifications').insert([{
          school_id: userRole?.school_id,
          title: params.title,
          message: params.message,
          target_audience: params.target || 'all'
        }]);
        if (error) throw error;
        setTaskFeedback(`✅ Broadcast "${params.title}" posted successfully to school dashboard!`);
        setTimeout(() => setTaskFeedback(null), 4000);
      }
      else if (taskName === 'prepare_whatsapp') {
        const phone = (params.phone || '').replace(/\D/g, '');
        const url = `https://wa.me/${phone}?text=${encodeURIComponent(params.message || '')}`;
        window.open(url, '_blank');
        setTaskFeedback(`✅ WhatsApp opened for ${phone}.`);
        setTimeout(() => setTaskFeedback(null), 3000);
      }
      else if (taskName === 'approve_leave') {
        const { error: err1 } = await supabase
          .from('leave_applications')
          .update({ status: 'approved' })
          .eq('id', params.id);
        if (err1) {
          await supabase.from('leave_requests').update({ status: 'approved' }).eq('id', params.id);
        }
        setTaskFeedback(`✅ Leave application approved.`);
        loadContext();
        setTimeout(() => setTaskFeedback(null), 3000);
      }
      else if (taskName === 'reject_leave') {
        const { error: err1 } = await supabase
          .from('leave_applications')
          .update({ status: 'rejected' })
          .eq('id', params.id);
        if (err1) {
          await supabase.from('leave_requests').update({ status: 'rejected' }).eq('id', params.id);
        }
        setTaskFeedback(`Leave application rejected.`);
        loadContext();
        setTimeout(() => setTaskFeedback(null), 3000);
      }
      else if (taskName === 'resolve_complaint') {
        await supabase
          .from('complaints')
          .update({ status: 'resolved' })
          .eq('id', params.id);
        setTaskFeedback(`✅ Complaint marked as resolved.`);
        loadContext();
        setTimeout(() => setTaskFeedback(null), 3000);
      }
      else if (taskName === 'navigate_to') {
        navigate(params.path);
        setIsOpen(false);
      }
      else if (taskName === 'search_student') {
        const q = encodeURIComponent(params.query || '');
        navigate(`/students${q ? `?search=${q}` : ''}`);
        setIsOpen(false);
      }
      else if (taskName === 'show_classes') {
        setTaskFeedback('Class data loaded below.');
        setTimeout(() => setTaskFeedback(null), 2500);
      }
    } catch (err: any) {
      console.error('Task execution failed:', err);
      setTaskFeedback(`❌ Task Failed: ${err.message || 'Unknown error'}`);
      setTimeout(() => setTaskFeedback(null), 5000);
    }
  };

  const handleCopy = (text: string, index: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  // Render message with embedded task blocks & interactive controls
  const renderMessageContent = (rawText: string, messageIndex: number) => {
    const taskMatch = rawText.match(/\[\[TASK:\s*([a-zA-Z0-9_]+),\s*([\s\S]*?)\]\]/);
    let cleanText = rawText;
    let taskBlock: React.ReactNode = null;

    if (taskMatch) {
      cleanText = rawText.replace(taskMatch[0], '').trim();
      const taskName = taskMatch[1];
      let params: any = {};
      try {
        params = JSON.parse(taskMatch[2]);
      } catch (e) {
        console.warn('Could not parse task parameters:', e);
      }

      if (taskName === 'broadcast_notification') {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-indigo-50 border border-indigo-100 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                Ready to Broadcast: <b>{params.title}</b>
              </span>
              <span className="px-2 py-0.5 rounded-full bg-indigo-200/60 text-indigo-800 text-[10px] font-black uppercase">
                Audience: {params.target || 'All'}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <button
                onClick={() => executeTask('broadcast_notification', params)}
                className="flex-1 py-2 px-3 bg-[#0071e3] hover:bg-[#0077ed] text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
              >
                <Zap className="w-3.5 h-3.5" /> Confirm &amp; Broadcast to Dashboard
              </button>
              <button
                onClick={() => handleCopy(params.message || cleanText, messageIndex)}
                className="p-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs transition-colors"
                title="Copy text"
              >
                {copiedIndex === messageIndex ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>
        );
      }
      else if (taskName === 'prepare_whatsapp') {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-emerald-50 border border-emerald-100 flex flex-col gap-2">
            <span className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-emerald-600" />
              WhatsApp Message Ready for {params.phone}
            </span>
            <button
              onClick={() => executeTask('prepare_whatsapp', params)}
              className="py-2 px-3 bg-[#25D366] hover:bg-[#20ba59] text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
            >
              <Share2 className="w-3.5 h-3.5" /> Open in WhatsApp
            </button>
          </div>
        );
      }
      else if (taskName === 'show_absentees' && schoolContext?.recentAbsentees) {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-amber-50 border border-amber-100 flex flex-col gap-2 text-xs">
            <span className="font-bold text-amber-950 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
              Today's Absent Students ({schoolContext.recentAbsentees.length})
            </span>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {schoolContext.recentAbsentees.map((s, i) => (
                <div key={i} className="flex items-center justify-between bg-white p-2 rounded-xl border border-amber-200/60">
                  <span className="font-semibold text-slate-800">{s.name} <span className="text-[10px] text-slate-400">({s.class})</span></span>
                  <button
                    onClick={() => executeTask('prepare_whatsapp', {
                      phone: s.phone || '',
                      message: `Dear Parent, your child ${s.name} is marked ABSENT today at ${schoolInfo?.name || 'school'}. Please inform us if on leave.`
                    })}
                    className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded-lg border border-emerald-200"
                  >
                    WhatsApp Alert
                  </button>
                </div>
              ))}
            </div>
            <button
              onClick={() => navigate('/attendance/daily-report')}
              className="text-[11px] font-bold text-indigo-600 hover:underline text-left mt-1"
            >
              View Full Attendance Sheet →
            </button>
          </div>
        );
      }
      else if (taskName === 'show_fee_defaulters' && schoolContext?.topDefaulters) {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-rose-50 border border-rose-100 flex flex-col gap-2 text-xs">
            <span className="font-bold text-rose-950 flex items-center gap-1.5">
              <Receipt className="w-3.5 h-3.5 text-rose-600" />
              Top Outstanding Accounts
            </span>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {schoolContext.topDefaulters.map((d, i) => (
                <div key={i} className="flex items-center justify-between bg-white p-2 rounded-xl border border-rose-200/60">
                  <div>
                    <span className="font-semibold text-slate-800">{d.name}</span>
                    <p className="text-[10px] text-rose-600 font-bold">Due: PKR {d.dues.toLocaleString()}</p>
                  </div>
                  <button
                    onClick={() => executeTask('prepare_whatsapp', {
                      phone: d.phone || '',
                      message: `Dear Parent, this is a reminder from ${schoolInfo?.name || 'School'} regarding pending dues of PKR ${d.dues.toLocaleString()} for ${d.name}. Kindly submit dues at the earliest.`
                    })}
                    className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded-lg border border-emerald-200"
                  >
                    Remind WhatsApp
                  </button>
                </div>
              ))}
            </div>
            <button
              onClick={() => navigate('/reports/arrears')}
              className="text-[11px] font-bold text-rose-700 hover:underline text-left mt-1"
            >
              Open Full Arrears Report →
            </button>
          </div>
        );
      }
      else if (taskName === 'review_leaves' && schoolContext?.pendingLeaveList) {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-indigo-50 border border-indigo-100 flex flex-col gap-2 text-xs">
            <span className="font-bold text-indigo-950 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-indigo-600" />
              Pending Staff Leave Applications
            </span>
            <div className="space-y-2">
              {schoolContext.pendingLeaveList.map((l, i) => (
                <div key={i} className="bg-white p-2.5 rounded-xl border border-indigo-100">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-slate-900">{l.staffName}</span>
                    <span className="text-[10px] text-slate-500">{l.dates}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mb-2">Reason: {l.reason}</p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => executeTask('approve_leave', { id: l.id })}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg transition-colors"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => executeTask('reject_leave', { id: l.id })}
                      className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold rounded-lg transition-colors"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      }
      else if (taskName === 'review_complaints' && schoolContext?.openComplaintList) {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-amber-50 border border-amber-100 flex flex-col gap-2 text-xs">
            <span className="font-bold text-amber-950 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-amber-600" />
              Open Inquiries &amp; Complaints
            </span>
            <div className="space-y-2">
              {schoolContext.openComplaintList.map((c, i) => (
                <div key={i} className="bg-white p-2.5 rounded-xl border border-amber-100">
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-bold text-slate-900">{c.title}</span>
                    <span className="text-[10px] text-slate-500 font-medium">From: {c.sender}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mb-2 line-clamp-2">{c.description}</p>
                  <button
                    onClick={() => executeTask('resolve_complaint', { id: c.id })}
                    className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg transition-colors"
                  >
                    Mark as Resolved
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      }
      else if (taskName === 'navigate_to') {
        taskBlock = (
          <div className="mt-2.5">
            <button
              onClick={() => executeTask('navigate_to', params)}
              className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <ArrowUpRight className="w-3.5 h-3.5" /> {params.label || 'Open Section'}
            </button>
          </div>
        );
      }
      else if (taskName === 'search_student') {
        taskBlock = (
          <div className="mt-2.5">
            <button
              onClick={() => executeTask('search_student', params)}
              className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <Users className="w-3.5 h-3.5" /> Search Students{params.query ? ` for "${params.query}"` : ''}
            </button>
          </div>
        );
      }
      else if (taskName === 'show_classes' && schoolContext?.classes) {
        taskBlock = (
          <div className="mt-3 p-3 rounded-2xl bg-violet-50 border border-violet-100 flex flex-col gap-2 text-xs">
            <span className="font-bold text-violet-950 flex items-center gap-1.5">
              <Brain className="w-3.5 h-3.5 text-violet-600" />
              Classes at {schoolInfo?.name || 'School'} ({schoolContext.classes.length} total)
            </span>
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {schoolContext.classes.map((c, i) => {
                const att = schoolContext.classAttendance?.find(a => a.name === c.name && a.section === c.section);
                return (
                  <div key={i} className="flex items-center justify-between bg-white p-2 rounded-xl border border-violet-100">
                    <span className="font-semibold text-slate-800">{c.name} {c.section}</span>
                    <div className="flex items-center gap-2 text-[10px]">
                      <span className="text-slate-500">{c.studentCount} students</span>
                      {att && att.pct >= 0 && (
                        <span className={cn(
                          'px-1.5 py-0.5 rounded-full font-bold',
                          att.pct >= 80 ? 'bg-emerald-100 text-emerald-700' : att.pct >= 60 ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'
                        )}>{att.pct}% att.</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              onClick={() => { navigate('/students'); setIsOpen(false); }}
              className="text-[11px] font-bold text-violet-700 hover:underline text-left mt-1"
            >
              Open Student Registry →
            </button>
          </div>
        );
      }
    }

    return (
      <div className="space-y-2">
        <p className="whitespace-pre-wrap leading-relaxed">{fmtText(cleanText)}</p>
        {taskBlock}
      </div>
    );
  };

  const botMsgCount = messages.filter(m => m.role === 'model').length;

  return (
    <>
      {/* ── Floating Trigger Button ───────────────────────────────────────── */}
      <motion.button
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.92 }}
        onClick={() => setIsOpen(true)}
        className={cn(
          "fixed bottom-6 right-6 z-[110] h-13 w-13 rounded-2xl flex items-center justify-center text-white cursor-pointer",
          "bg-gradient-to-br from-[#0071e3] to-[#5ac8fa]",
          "shadow-[0_8px_32px_rgba(0,113,227,0.38)] border border-white/20",
          isOpen ? "opacity-0 pointer-events-none scale-0" : "opacity-100 scale-100",
          "transition-all duration-300"
        )}
        title="Open EduBot AI Copilot"
      >
        <Sparkles className="w-5.5 h-5.5 drop-shadow-sm" />
        {botMsgCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-emerald-500 rounded-full border-2 border-white text-[8px] font-black text-white flex items-center justify-center shadow-sm">
            {botMsgCount}
          </span>
        )}
      </motion.button>

      {/* ── Main AI Assistant Window ──────────────────────────────────────── */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={{ type: 'spring', duration: 0.4, bounce: 0.12 }}
            className={cn(
              "fixed z-[120] bottom-4 right-4 sm:bottom-6 sm:right-6 flex flex-col",
              "bg-white/97 backdrop-blur-3xl",
              "border border-black/[0.08] shadow-[0_32px_80px_rgba(0,0,0,0.20)]",
              "rounded-[28px] overflow-hidden",
              isExpanded
                ? "top-4 left-4 sm:top-6 sm:left-auto sm:w-[600px] h-[calc(100vh-2rem)]"
                : "w-[calc(100vw-2rem)] sm:w-[440px] h-[600px] max-h-[88vh]"
            )}
          >
            {/* ── Header ───────────────────────────────────────────────────── */}
            <div className="shrink-0">
              <div className="px-5 py-3.5 flex items-center justify-between bg-gradient-to-b from-white to-[#fbfbfd]">
                <div className="flex items-center gap-3">
                  <div className="relative">
                    <div className="w-9 h-9 rounded-[12px] bg-gradient-to-br from-[#0071e3] to-[#5ac8fa] flex items-center justify-center shadow-sm">
                      <Bot className="w-4.5 h-4.5 text-white" />
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white shadow-sm" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-[#1d1d1f] tracking-tight">EduBot</span>
                      <span className="text-[9px] font-black uppercase tracking-widest text-[#0071e3] bg-blue-50 px-1.5 py-0.5 rounded-full border border-blue-100/80">
                        AI
                      </span>
                    </div>
                    <p className="text-[10px] text-[#86868b] font-medium leading-none mt-0.5 truncate max-w-[180px]">
                      {schoolInfo?.name || 'School Management Copilot'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-0.5">
                  {messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMessages([])}
                      className="p-1.5 hover:bg-black/[0.04] rounded-lg text-[#86868b] hover:text-[#1d1d1f] transition-colors cursor-pointer"
                      title="Clear conversation"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsExpanded(!isExpanded)}
                    className="p-1.5 hover:bg-black/[0.04] rounded-lg text-[#86868b] hover:text-[#1d1d1f] transition-colors cursor-pointer"
                    title={isExpanded ? 'Collapse' : 'Expand'}
                  >
                    {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="p-1.5 hover:bg-rose-50 hover:text-rose-500 rounded-lg text-[#86868b] transition-colors cursor-pointer"
                    title="Close"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Live Stats Strip */}
              {schoolContext && (schoolContext.studentCount != null || schoolContext.attPct != null) && (
                <div className="px-5 py-2 flex items-center gap-4 bg-[#f5f5f7] border-t border-b border-black/[0.05]">
                  {schoolContext.studentCount != null && (
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <GraduationCap className="w-3 h-3 text-[#86868b]" />
                      <span className="font-bold text-[#1d1d1f]">{schoolContext.studentCount.toLocaleString()}</span>
                      <span className="text-[#86868b]">students</span>
                    </div>
                  )}
                  {schoolContext.attPct != null && (
                    <div className={cn(
                      'flex items-center gap-1.5 text-[10px]',
                      schoolContext.attPct >= 75 ? 'text-emerald-600' : schoolContext.attPct >= 60 ? 'text-amber-600' : 'text-rose-600'
                    )}>
                      <Activity className="w-3 h-3" />
                      <span className="font-bold">{schoolContext.attPct}%</span>
                      <span className="text-[#86868b]">present</span>
                    </div>
                  )}
                  {schoolContext.collectionPct != null && (
                    <div className="flex items-center gap-1.5 text-[10px] text-indigo-600">
                      <Receipt className="w-3 h-3" />
                      <span className="font-bold">{schoolContext.collectionPct}%</span>
                      <span className="text-[#86868b]">fees</span>
                    </div>
                  )}
                  {schoolContext.openComplaints > 0 && (
                    <div className="flex items-center gap-1.5 text-[10px] text-rose-500 ml-auto">
                      <AlertCircle className="w-3 h-3" />
                      <span className="font-bold">{schoolContext.openComplaints}</span>
                      <span className="text-[#86868b]">open</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Task Toast */}
            <AnimatePresence>
              {taskFeedback && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden shrink-0"
                >
                  <div className="px-4 py-2 bg-indigo-600 text-white text-xs font-semibold text-center">
                    {taskFeedback}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Chat Body */}
            <div
              ref={scrollRef}
              className="flex-1 overflow-y-auto text-xs font-medium custom-scrollbar"
              style={{ padding: '16px 20px' }}
            >
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center select-none px-1 space-y-5">
                  {/* Icon */}
                  <div className="relative">
                    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#0071e3]/10 to-[#5ac8fa]/10 border border-[#0071e3]/10 flex items-center justify-center">
                      <Sparkles className="w-8 h-8 text-[#0071e3]" />
                    </div>
                    <motion.div
                      animate={{ scale: [1, 1.18, 1], opacity: [0.4, 0.15, 0.4] }}
                      transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
                      className="absolute inset-0 rounded-2xl bg-[#0071e3]/10"
                    />
                  </div>

                  {/* Intro text */}
                  <div>
                    <h4 className="text-[15px] font-semibold text-[#1d1d1f] tracking-tight">How can I help?</h4>
                    <p className="text-[11px] text-[#86868b] mt-1 max-w-[260px] leading-relaxed mx-auto">
                      I have live access to your school data. Ask questions, navigate the portal, or execute tasks.
                    </p>
                  </div>

                  {/* Quick action grid */}
                  <div className="grid grid-cols-3 gap-2 w-full">
                    {QUICK_ACTIONS.map((item, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleSend(item.query)}
                        className={cn(
                          'flex flex-col items-center gap-1.5 p-3 rounded-2xl border transition-all cursor-pointer text-center group',
                          'bg-black/[0.02] border-black/[0.05]',
                          'hover:border-[#0071e3]/25 hover:bg-[#0071e3]/[0.05]',
                          'active:scale-95'
                        )}
                      >
                        <span className="text-xl leading-none">{item.icon}</span>
                        <span className="text-[10px] font-semibold text-[#1d1d1f] leading-tight group-hover:text-[#0071e3] transition-colors">
                          {item.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {messages.map((m, i) => (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2 }}
                      key={i}
                      className={cn('flex gap-2.5', m.role === 'user' ? 'flex-row-reverse' : 'flex-row')}
                    >
                      <div className={cn(
                        'w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
                        m.role === 'user'
                          ? 'bg-[#1d1d1f] text-white'
                          : 'bg-gradient-to-br from-[#0071e3] to-[#5ac8fa] text-white shadow-sm'
                      )}>
                        {m.role === 'user' ? <User className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
                      </div>
                      <div className={cn(
                        'max-w-[86%] rounded-2xl text-[12.5px] leading-relaxed px-4 py-2.5',
                        m.role === 'user'
                          ? 'bg-[#0071e3] text-white rounded-tr-sm font-medium shadow-sm'
                          : 'bg-[#f5f5f7] text-[#1d1d1f] rounded-tl-sm border border-black/[0.04]'
                      )}>
                        {renderMessageContent(m.text, i)}
                      </div>
                    </motion.div>
                  ))}

                  {isLoading && (
                    <div className="flex gap-2.5 items-start">
                      <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-[#0071e3] to-[#5ac8fa] flex items-center justify-center text-white shrink-0 mt-0.5 shadow-sm">
                        <Bot className="w-3 h-3" />
                      </div>
                      <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-[#f5f5f7] border border-black/[0.04] flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#86868b] animate-bounce [animation-delay:-0.3s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-[#86868b] animate-bounce [animation-delay:-0.15s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-[#86868b] animate-bounce" />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Input Hub */}
            <div className="p-4 bg-white border-t border-black/[0.06] shrink-0">
              <form onSubmit={(e) => { e.preventDefault(); handleSend(); }}>
                <div className={cn(
                  'flex items-center gap-2 rounded-2xl border px-3 py-2 transition-all',
                  'bg-[#f5f5f7] border-black/[0.07]',
                  'focus-within:bg-white focus-within:border-[#0071e3]/40 focus-within:ring-3 focus-within:ring-[#0071e3]/10'
                )}>
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Ask EduBot anything about your school..."
                    className="flex-1 bg-transparent outline-none text-[12.5px] text-[#1d1d1f] placeholder:text-[#86868b]"
                  />
                  <button
                    type="submit"
                    disabled={!input.trim() || isLoading}
                    className="w-7 h-7 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-30 text-white flex items-center justify-center transition-all shrink-0 cursor-pointer active:scale-90"
                  >
                    {isLoading
                      ? <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      : <Send className="w-3.5 h-3.5" />
                    }
                  </button>
                </div>
              </form>
              <p className="text-center text-[10px] text-[#86868b] mt-2">
                Powered by Gemini · Free Autonomous School Copilot
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
