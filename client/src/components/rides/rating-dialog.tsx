import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Star } from "lucide-react";

interface RatingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rideId: string;
  toUserId: string;
  toUserName: string;
}

export function RatingDialog({
  open,
  onOpenChange,
  rideId,
  toUserId,
  toUserName,
}: RatingDialogProps) {
  const { toast } = useToast();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");

  const rateMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/ratings", {
        rideId,
        toUserId,
        rating,
        comment: comment.trim() || undefined,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Review submitted",
        description: `Thank you for rating ${toUserName}.`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/users", toUserId, "ratings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/rides/my"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/my"] });
      setComment("");
      setRating(5);
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast({
        title: "Could not submit review",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-rating">
        <DialogHeader>
          <DialogTitle>Rate {toUserName}</DialogTitle>
          <DialogDescription>
            Share your experience from this completed campus trip.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div>
            <Label className="mb-2 block">Rating</Label>
            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  className="p-1 rounded hover:bg-muted transition-colors"
                  data-testid={`button-star-${star}`}
                  aria-label={`Rate ${star} stars`}
                >
                  <Star
                    className={`w-7 h-7 ${
                      star <= rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground"
                    }`}
                  />
                </button>
              ))}
              <span className="text-sm font-medium ml-2">{rating} / 5</span>
            </div>
          </div>

          <div>
            <Label htmlFor="rating-comment" className="mb-2 block">
              Comment (optional)
            </Label>
            <Textarea
              id="rating-comment"
              placeholder="Punctual, safe driving, friendly conversation..."
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              data-testid="textarea-rating-comment"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => rateMutation.mutate()}
            disabled={rateMutation.isPending}
            data-testid="button-submit-rating"
          >
            {rateMutation.isPending ? "Submitting..." : "Submit Rating"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
