import { graphql } from '@/gql';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Button, toast } from '@vendure/dashboard';
import { useState } from 'react';
import { errorMessage } from '../../tenancy/dashboard/error-message';

const problemsDocument = graphql(`
  query EndofsznCardPaymentProblems($orderId: ID!) {
    cardPaymentProblems(orderId: $orderId) {
      unsentRefunds {
        id
        total
        createdAt
        error
      }
      chargedPayments {
        paymentIntentId
        amount
        currency
        createdAt
      }
    }
  }
`);

const sendAgainDocument = graphql(`
  mutation EndofsznSendRefundAgain($refundId: ID!) {
    sendRefundAgain(refundId: $refundId) {
      id
      state
    }
  }
`);

const refundChargedDocument = graphql(`
  mutation EndofsznRefundChargedCardPayment(
    $orderId: ID!
    $paymentIntentId: String!
  ) {
    refundChargedCardPayment(
      orderId: $orderId
      paymentIntentId: $paymentIntentId
    ) {
      chargedPayments {
        paymentIntentId
      }
    }
  }
`);

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(amount / 100);
const when = (date: string) => new Date(date).toLocaleString();

/** The order's card payment problems; the block renders only when there are some (`shouldRender`). */
export function useCardPaymentProblems(orderId: string | undefined) {
  const { data } = useQuery({
    queryKey: ['endofszn-card-payment-problems', orderId],
    queryFn: () => api.query(problemsDocument, { orderId: orderId as string }),
    enabled: !!orderId,
  });
  const problems = data?.cardPaymentProblems;
  return problems &&
    (problems.unsentRefunds.length || problems.chargedPayments.length)
    ? problems
    : null;
}

/**
 * Card payment problems on the order page: refunds Stripe couldn't be reached for, and payments that were charged but
 * couldn't be added to the order. Nothing here happens by itself; a person chooses.
 */
export function CardPaymentProblems({
  orderId,
  currency,
}: {
  orderId: string;
  currency: string;
}) {
  const queryClient = useQueryClient();
  const problems = useCardPaymentProblems(orderId);
  const [busy, setBusy] = useState<string | null>(null);
  if (!problems) {
    return null;
  }

  const run = async (
    id: string,
    work: () => Promise<unknown>,
    done: string,
  ) => {
    setBusy(id);
    try {
      await work();
      toast.success(done);
      await queryClient.invalidateQueries();
    } catch (err) {
      toast.error(errorMessage(err, 'That did not work. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 text-sm">
      {problems.unsentRefunds.map((refund) => (
        <div
          key={refund.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
        >
          <div>
            <div className="font-medium">
              Refund of {money(refund.total, currency)} not confirmed by Stripe
            </div>
            <div className="text-muted-foreground">
              Asked for {when(refund.createdAt)}. Stripe couldn't be reached
              {refund.error ? ` (${refund.error})` : ''}. Sending it again
              checks Stripe first, so the shopper is never refunded twice.
            </div>
          </div>
          <Button
            disabled={busy !== null}
            onClick={() =>
              run(
                refund.id,
                () => api.mutate(sendAgainDocument, { refundId: refund.id }),
                'Refund sent',
              )
            }
          >
            Send refund again
          </Button>
        </div>
      ))}
      {problems.chargedPayments.map((payment) => (
        <div
          key={payment.paymentIntentId}
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
        >
          <div>
            <div className="font-medium">
              {money(payment.amount, payment.currency)} charged but not on this
              order
            </div>
            <div className="text-muted-foreground">
              Paid {when(payment.createdAt)} ({payment.paymentIntentId}).
              Nothing was refunded. Fulfil the order with it, or refund it in
              full. The order history says why it couldn't be added.
            </div>
          </div>
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => {
              if (
                !window.confirm(
                  `Refund ${money(payment.amount, payment.currency)} to the shopper in full?`,
                )
              )
                return;
              void run(
                payment.paymentIntentId,
                () =>
                  api.mutate(refundChargedDocument, {
                    orderId,
                    paymentIntentId: payment.paymentIntentId,
                  }),
                'Payment refunded',
              );
            }}
          >
            Refund in full
          </Button>
        </div>
      ))}
    </div>
  );
}
