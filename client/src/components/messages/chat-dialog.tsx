import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Send, MessageCircle, AlertCircle } from "lucide-react";

interface ChatDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  otherUserId: string;
  otherUserName: string;
  rideId?: string;
  currentUserId?: string;
}

interface ChatMessage {
  id: string;
  fromUserId: string;
  toUserId: string;
  rideId?: string | null;
  content: string;
  createdAt?: string;
}

export function ChatDialog({
  open,
  onOpenChange,
  otherUserId,
  otherUserName,
  rideId,
  currentUserId,
}: ChatDialogProps) {
  const { toast } = useToast();
  const [content, setContent] = useState("");

  const queryPath = rideId
    ? `/api/messages/${otherUserId}?rideId=${encodeURIComponent(rideId)}`
    : `/api/messages/${otherUserId}`;

  const {
    data: messages = [],
    isLoading,
    isError,
    error,
  } = useQuery<ChatMessage[]>({
    queryKey: ["/api/messages", otherUserId, rideId ?? "all"],
    enabled: open && Boolean(otherUserId),
    refetchInterval: open ? 5000 : false,
    queryFn: async () => {
      const res = await apiRequest("GET", queryPath);
      return res.json();
    },
  });

  const sendMutation = useMutation({
    mutationFn: async (text: string) => {
      const res = await apiRequest("POST", "/api/messages", {
        toUserId: otherUserId,
        rideId: rideId || undefined,
        content: text,
      });
      return res.json();
    },
    onSuccess: () => {
      setContent("");
      queryClient.invalidateQueries({ queryKey: ["/api/messages", otherUserId, rideId ?? "all"] });
    },
    onError: (err: Error) => {
      toast({
        title: "Message failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) return;
    sendMutation.mutate(trimmed);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-chat">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageCircle className="w-5 h-5 text-primary" />
            Chat with {otherUserName}
          </DialogTitle>
          <DialogDescription>
            Verified ride participant messaging. Coordinate pickup details safely.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="h-72 border rounded-xl p-3 bg-muted/20">
          {isLoading ? (
            <div className="h-full flex items-center justify-center text-sm text-muted-foreground gap-2 py-12">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading messages...
            </div>
          ) : isError ? (
            <div className="flex items-start gap-2 text-sm text-destructive p-3 bg-destructive/10 rounded-lg">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{(error as Error)?.message || "Unable to load conversation."}</span>
            </div>
          ) : messages.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-12">
              No messages yet. Say hello to coordinate pickup!
            </p>
          ) : (
            <div className="space-y-2.5">
              {messages.map((msg) => {
                const isMine = currentUserId ? msg.fromUserId === currentUserId : msg.toUserId === otherUserId;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMine ? "items-end" : "items-start"}`}
                    data-testid={`message-bubble-${msg.id}`}
                  >
                    <div
                      className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${
                        isMine
                          ? "bg-primary text-primary-foreground"
                          : "bg-card border border-border text-foreground"
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>

        <form onSubmit={handleSend} className="flex gap-2">
          <Input
            placeholder="Write a message..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            maxLength={2000}
            disabled={isError || sendMutation.isPending}
            data-testid="input-chat-message"
          />
          <Button
            type="submit"
            size="icon"
            disabled={isError || sendMutation.isPending || !content.trim()}
            data-testid="button-send-chat"
          >
            {sendMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
