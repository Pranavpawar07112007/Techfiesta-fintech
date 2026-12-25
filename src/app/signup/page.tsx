'use client';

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
import { Label } from '@/components/ui/label';
import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import {
  initiateEmailSignUp,
  useAuth,
  useFirestore,
  useUser,
  setDocumentNonBlocking,
  doc,
} from '@/lib/local';
import { FormEventHandler, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import Image from 'next/image';


export default function SignupPage() {
  const auth = useAuth();
  const firestore = useFirestore();
  const { user, isUserLoading } = useUser();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);


  useEffect(() => {
    if (!isUserLoading && user) {
      router.push('/dashboard');
    }
  }, [user, isUserLoading, router]);

  const handleEmailSignup: FormEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    setError(null);
    const target = event.currentTarget;
    const email = (target.elements.namedItem('email') as HTMLInputElement).value;
    const password = (target.elements.namedItem('password') as HTMLInputElement).value;
    const firstName = (target.elements.namedItem('firstName') as HTMLInputElement).value;
    const lastName = (target.elements.namedItem('lastName') as HTMLInputElement).value;

    try {
      const displayName = `${firstName} ${lastName}`.trim();
      const userCredential = await initiateEmailSignUp(auth, email, password, displayName);

      if (userCredential?.user) {
        const profileRef = doc(firestore, 'users', userCredential.user.uid, 'profile', userCredential.user.uid);
        const profileData = {
          id: userCredential.user.uid,
          firstName: firstName,
          lastName: lastName,
          email: email,
          signupDate: new Date().toISOString(),
          points: 0,
        };
        setDocumentNonBlocking(profileRef, profileData, { merge: false });
      }
    } catch (error: any) {
      if (error.code === 'auth/email-already-in-use') {
        setError('This email is already in use. Please log in or use a different email.');
      } else {
        setError('An unexpected error occurred during signup. Please try again.');
        console.error('Error signing up with email:', error);
      }
    }
  };
  
  if (isUserLoading || user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <p>Loading...</p>
      </div>
    );
  }


  return (
    <div className="flex min-h-screen items-center justify-center bg-transparent">
      <Card className="w-full max-w-md">
        <form onSubmit={handleEmailSignup}>
          <CardHeader className="space-y-1 text-center">
            <div className="inline-flex items-center justify-center gap-2">
              <Image src="/favicon.ico" alt="FinSaathi Logo" width={32} height={32} />
              <CardTitle className="text-3xl">FinSaathi</CardTitle>
            </div>
            <CardDescription>
              Create an account to start managing your finances
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
             {error && (
                <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>
                        {error}
                    </AlertDescription>
                </Alert>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="firstName">First Name</Label>
                <Input
                  id="firstName"
                  name="firstName"
                  placeholder="John"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lastName">Last Name</Label>
                <Input
                  id="lastName"
                  name="lastName"
                  placeholder="Doe"
                  required
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                name="email"
                placeholder="m@example.com"
                required
                onChange={() => setError(null)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" name="password" required onChange={() => setError(null)} />
            </div>
          </CardContent>
          <CardFooter className="flex flex-col gap-4">
            <Button className="w-full" type="submit">
              Sign up
            </Button>
            <div className="text-center text-sm">
              Already have an account?
              <Link href="/login" className="ml-1 underline">
                Log in
              </Link>
            </div>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
