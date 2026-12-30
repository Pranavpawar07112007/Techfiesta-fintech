'use client';

import React, { useEffect, useState, useRef, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Bot,
  User,
  Send,
  Loader2,
  AlertTriangle,
  Mic,
  MicOff,
} from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { AnimatedSection } from '@/components/animated-section';

interface Message {
  role: 'user' | 'model';
  content: string;
  toolsInvoked?: string[];
  isError?: boolean;
}

const QUICK_PROMPTS = [
  'Audit my 0-100 Financial Health Score',
  'Why did my Food & Dining spend drift?',
  'Can I afford a ₹25,000 car EMI + ₹60,000 trip next month?',
  'Which recurring commitments take the biggest bite of my salary?',
];

declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-background/70 px-1 py-0.5 font-mono text-xs"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return <span key={idx}>{part}</span>;
  });
}

function MarkdownMessage({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0].ordered;
    const items = listItems;
    listItems = [];
    const ListTag = isOrdered ? 'ol' : 'ul';
    blocks.push(
      <ListTag
        key={`${keyPrefix}-list-${blocks.length}`}
        className={cn(
          'my-1.5 space-y-1 pl-5',
          isOrdered ? 'list-decimal' : 'list-disc'
        )}
      >
        {items.map((item, i) => (
          <li key={i} className="leading-relaxed">
            {renderInlineMarkdown(item.text)}
          </li>
        ))}
      </ListTag>
    );
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`l${idx}`);
      return;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      flushList(`l${idx}`);
      blocks.push(
        <h4
          key={`h-${idx}`}
          className="mt-2.5 mb-1 text-sm font-semibold text-foreground first:mt-0"
        >
          {renderInlineMarkdown(headingMatch[2])}
        </h4>
      );
      return;
    }
    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (listItems.length > 0 && listItems[0].ordered) flushList(`l${idx}`);
      listItems.push({ ordered: false, text: bulletMatch[1] });
      return;
    }
    const numMatch = line.match(/^\d+\.\s+(.*)$/);
    if (numMatch) {
      if (listItems.length > 0 && !listItems[0].ordered) flushList(`l${idx}`);
      listItems.push({ ordered: true, text: numMatch[1] });
      return;
    }
    flushList(`l${idx}`);
    blocks.push(
      <p key={`p-${idx}`} className="leading-relaxed">
        {renderInlineMarkdown(line)}
      </p>
    );
  });
  flushList('end');

  return <div className="space-y-1.5">{blocks}</div>;
}

function ChatbotContent() {
  const searchParams = useSearchParams();
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);

  const [inputValue, setInputValue] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [source, setSource] = useState<'live' | 'preview'>('preview');
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'model',
      content:
        'Hello! I am your tool-grounded FinSaathi AI Advisor. Every ₹ figure I share comes from deterministic Python ML tools — pick a quick prompt above or ask any affordability question below.',
      toolsInvoked: [],
    },
  ]);

  const { toast } = useToast();
  const [isListening, setIsListening] = useState(false);

  // Pre-fill input when deep-linked from /simulator or /dashboard
  useEffect(() => {
    const promptParam = searchParams.get('prompt');
    if (promptParam) {
      setInputValue(promptParam);
    }
  }, [searchParams]);

  // Speech recognition setup
  useEffect(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = 'en-IN';

      recognitionRef.current.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((result: any) => result[0])
          .map((result) => result.transcript)
          .join('');
        setInputValue(transcript);
      };

      recognitionRef.current.onerror = (event: any) => {
        setIsListening(false);
        toast({
          variant: 'destructive',
          title: 'Voice Error',
          description: `Speech recognition error: ${event.error}.`,
        });
      };

      recognitionRef.current.onend = () => {
        setIsListening(false);
      };
    }
  }, [toast]);

  const handleToggleListening = () => {
    if (!recognitionRef.current) {
      toast({
        variant: 'destructive',
        title: 'Unsupported Browser',
        description: 'Your browser does not support voice recognition.',
      });
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
    } else {
      recognitionRef.current.start();
    }
    setIsListening(!isListening);
  };

  useEffect(() => {
    if (scrollAreaRef.current) {
      const viewport = scrollAreaRef.current.querySelector(
        '[data-radix-scroll-area-viewport]'
      );
      if (viewport) {
        viewport.scrollTop = viewport.scrollHeight;
      }
    }
  }, [messages, isSubmitting]);

  const history = useMemo(
    () =>
      messages
        .filter((_, idx) => idx > 0)
        .reduce((acc, msg) => {
          if (msg.role === 'user') {
            acc.push({ user: msg.content, model: '' });
          } else if (acc.length > 0) {
            acc[acc.length - 1].model = msg.content.replace(/<[^>]*>?/gm, '');
          }
          return acc;
        }, [] as { user: string; model: string }[]),
    [messages]
  );

  const sendMessage = async (rawMessage: string) => {
    const trimmed = rawMessage.trim();
    if (!trimmed || isSubmitting) return;

    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInputValue('');
    setIsSubmitting(true);

    // 1. Primary path: authenticated tool-grounded Python FastAPI endpoint (POST /api/v1/chat)
    try {
      const data = await apiPost<{ reply: string; tools_invoked?: string[] }>(
        '/api/v1/chat',
        {
          message: trimmed,
          history,
        }
      );
      setSource('live');
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          content: data.reply,
          toolsInvoked: Array.isArray(data.tools_invoked)
            ? data.tools_invoked
            : [],
        },
      ]);
      setIsSubmitting(false);
      return;
    } catch {
      // Fall through to clear error state when FastAPI is unavailable or unauthenticated.
    }

    // 2. Clear error state if backend is unreachable or busy
    setMessages((prev) => [
      ...prev,
      {
        role: 'model',
        content:
          'Sorry, the AI Advisor is taking a moment to respond right now. Please try sending your message again.',
        isError: true,
      },
    ]);
    setIsSubmitting(false);
  };

  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        <AnimatedSection>
          <Card className="flex h-[85vh] flex-col">
            <CardHeader className="space-y-3 border-b pb-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Bot className="text-primary" />
                    FinSaathi AI Advisor
                  </CardTitle>
                  <CardDescription>
                    Unified tool-grounded advisor powered by Python ML — zero
                    raw PII sent to Gemini, zero LLM arithmetic.
                  </CardDescription>
                </div>
                <Badge variant={source === 'live' ? 'default' : 'secondary'}>
                  {source === 'live' ? 'Live FastAPI' : 'Live AI Advisor'}
                </Badge>
              </div>
              {/* 4 Proactive Quick-Action Chips (replaces pruned /advice page) */}
              <div className="flex flex-wrap gap-2">
                {QUICK_PROMPTS.map((prompt) => (
                  <Button
                    key={prompt}
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={() => void sendMessage(prompt)}
                    className="h-auto whitespace-normal py-1.5 text-left text-xs"
                  >
                    {prompt}
                  </Button>
                ))}
              </div>
            </CardHeader>

            <CardContent className="flex-1 overflow-hidden pt-4">
              <ScrollArea className="h-full" ref={scrollAreaRef}>
                <div className="space-y-6 pr-4">
                  {messages.map((msg, index) => (
                    <div
                      key={index}
                      className={cn(
                        'flex items-start gap-3',
                        msg.role === 'user' && 'justify-end'
                      )}
                    >
                      {msg.role === 'model' && (
                        <Avatar className="size-8 border">
                          <AvatarFallback>
                            <Bot className="size-4" />
                          </AvatarFallback>
                        </Avatar>
                      )}
                      <div className="flex max-w-xl flex-col gap-2">
                        <div
                          className={cn(
                            'rounded-lg px-4 py-3 text-sm',
                            msg.role === 'user'
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-muted',
                            msg.isError && 'bg-destructive/10 text-destructive'
                          )}
                        >
                          {msg.isError ? (
                            <div className="flex items-start gap-2">
                              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                              <p>{msg.content}</p>
                            </div>
                          ) : msg.role === 'model' ? (
                            <MarkdownMessage content={msg.content} />
                          ) : (
                            <p className="whitespace-pre-wrap">{msg.content}</p>
                          )}
                        </div>
                        {msg.role === 'model' &&
                          Array.isArray(msg.toolsInvoked) &&
                          msg.toolsInvoked.length > 0 && (
                            <div
                              className="flex flex-wrap items-center gap-1.5 px-1"
                              aria-label="Tools invoked"
                            >
                              {msg.toolsInvoked.map((tool) => (
                                <Badge
                                  key={tool}
                                  variant="outline"
                                  className="border-emerald-500/40 bg-emerald-500/10 font-mono text-[10px] font-medium text-emerald-700 dark:text-emerald-400"
                                >
                                  {tool}
                                </Badge>
                              ))}
                            </div>
                          )}
                      </div>
                      {msg.role === 'user' && (
                        <Avatar className="size-8 border">
                          <AvatarFallback>
                            <User className="size-4" />
                          </AvatarFallback>
                        </Avatar>
                      )}
                    </div>
                  ))}
                  {isSubmitting && (
                    <div className="flex items-start gap-3">
                      <Avatar className="size-8 border">
                        <AvatarFallback>
                          <Bot className="size-4" />
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex max-w-md items-center gap-2 rounded-lg bg-muted px-4 py-3 text-sm">
                        <Loader2 className="size-4 animate-spin" />
                        <span>Consulting Python ML tools...</span>
                      </div>
                    </div>
                  )}
                </div>
              </ScrollArea>
            </CardContent>

            <CardFooter className="border-t pt-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage(inputValue);
                }}
                className="flex w-full items-center gap-2"
              >
                <Input
                  id="chatbot-message-input"
                  name="message"
                  aria-label="Ask AI Advisor"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  placeholder="Ask about affordability, health score, or spending drift..."
                  autoComplete="off"
                  disabled={isSubmitting}
                />
                <Button
                  type="button"
                  size="icon"
                  variant={isListening ? 'destructive' : 'outline'}
                  onClick={handleToggleListening}
                  disabled={isSubmitting}
                  aria-label="Toggle voice input"
                >
                  {isListening ? <MicOff /> : <Mic />}
                </Button>
                <Button
                  type="submit"
                  size="icon"
                  disabled={isSubmitting}
                  aria-label="Send message"
                >
                  {isSubmitting ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <Send />
                  )}
                </Button>
              </form>
            </CardFooter>
          </Card>
        </AnimatedSection>
      </main>
    </div>
  );
}

export default function ChatbotPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen w-full flex-col p-4 md:p-8">
          <Skeleton className="h-[80vh] w-full" />
        </div>
      }
    >
      <ChatbotContent />
    </Suspense>
  );
}
