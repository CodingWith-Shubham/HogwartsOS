'use client';

import { ReferenceFiles } from '@/components/client-profile/ReferenceFiles';
import React, { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { User, Building, Phone, Mail, Globe, Clock, MessageSquare, Sliders, Music, CheckCircle, Sparkles, Loader2 } from 'lucide-react';
import { AuthShell } from '@/components/layout/AuthShell';
import { toast } from 'sonner';

function OnboardingForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  // Files the profile had when this page opened, so saving keeps ones the studio added meanwhile.
  const [loadedAttachments, setLoadedAttachments] = useState<string[]>([]);
  const [lockedFields, setLockedFields] = useState<Record<string, boolean>>({});

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    companyName: '',
    country: '',
    preferredCommunication: '',
    alternateContact: '',

    preferredEditingStyle: '',
    preferredLanguage: '',
    brandingGuidelines: '',
    colorPreferences: '',
    fontPreferences: '',
    musicPreferences: '',
    subtitlePreferences: '',
    deliveryFormat: '',
    turnaroundPreference: '',
    revisionExpectations: '',
    additionalPreferences: '',
    referenceLinks: '',
    attachments: [] as string[],
  });

  useEffect(() => {
    if (!token) {
      setError('Invalid or missing onboarding link.');
      setLoading(false);
      return;
    }

    const fetchProfile = async () => {
      try {
        const res = await fetch(`/api/public/client-profile?token=${token}`);
        const data = await res.json();
        
        if (res.ok) {
          const profile = data.profile ?? data;
          setFormData(prev => ({
            ...prev,
            ...profile,
            attachments: profile.attachments ?? [],
          }));
          setLoadedAttachments(profile.attachments ?? []);
          setLockedFields({
            name: !!profile.name,
            email: !!profile.email,
            phone: !!profile.phone,
            companyName: !!profile.companyName
          });
        } else {
          setError(data.error || 'This link has expired or is invalid.');
        }
      } catch (err) {
        setError('Failed to connect to the server.');
      } finally {
        setLoading(false);
      }
    };

    fetchProfile();
  }, [token]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setSaving(true);
    try {
      const res = await fetch(`/api/public/client-profile`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ ...formData, attachmentsSeen: loadedAttachments })
      });
      const data = await res.json();

      if (res.ok) {
        setSuccess(true);
        toast.success('Profile saved successfully!');
      } else {
        toast.error('Failed to save profile', { description: data.error });
      }
    } catch (err) {
      toast.error('Connection error while saving profile');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-background text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading your profile
      </div>
    );
  }

  if (error) {
    return (
      <AuthShell title="This link does not work" description={error}>
        <p>Ask your contact at Hogwarts Media to send you a new one.</p>
      </AuthShell>
    );
  }

  if (success) {
    return (
      <AuthShell
        title="Thank you, your profile is saved"
        description="Our editors will use it to match your videos to your brand."
      >
        <p>You can close this tab.</p>
      </AuthShell>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-12 text-foreground sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-8">
          <p className="font-semibold">Hogwarts Media</p>
          <h1 className="mt-6 text-2xl font-semibold tracking-[-0.01em]">Tell us about your brand</h1>
          <p className="mt-1 text-muted-foreground">
            Fill in what you know. Our editors work from these answers.
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="w-full">
            <Card className="overflow-hidden rounded-lg mt-8">
              
              <div className="m-0 focus-visible:outline-none">
                <CardHeader>
                  <CardTitle>Style and branding</CardTitle>
                  <CardDescription>Tell us how you want your videos to look and feel.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-6 pb-8">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2 md:col-span-2">
                      <Label htmlFor="brandingGuidelines">Brand guidelines and fonts</Label>
                      <Textarea id="brandingGuidelines" name="brandingGuidelines" value={formData.brandingGuidelines} onChange={handleChange} className="min-h-[100px] resize-y" placeholder="Links to your brand kit, specific fonts to use, hex codes, etc" />
                    </div>
                    
                    <div className="space-y-2">
                      <Label htmlFor="preferredEditingStyle">Editing style</Label>
                      <Input id="preferredEditingStyle" name="preferredEditingStyle" value={formData.preferredEditingStyle} onChange={handleChange} placeholder="Fast-paced, documentary, minimalist, cinematic" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="preferredLanguage">Language</Label>
                      <Input id="preferredLanguage" name="preferredLanguage" value={formData.preferredLanguage} onChange={handleChange} className="" placeholder="English, Hindi, etc" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="colorPreferences">Colours</Label>
                      <Input id="colorPreferences" name="colorPreferences" value={formData.colorPreferences} onChange={handleChange} className="" placeholder="Hex codes (#FF0000) or Moody/Vibrant" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="fontPreferences">Fonts</Label>
                      <Input id="fontPreferences" name="fontPreferences" value={formData.fontPreferences} onChange={handleChange} className="" placeholder="Inter, Montserrat, Futura" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="musicPreferences">Music</Label>
                      <Input id="musicPreferences" name="musicPreferences" value={formData.musicPreferences} onChange={handleChange} className="" placeholder="Upbeat, lofi, dramatic, corporate" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="subtitlePreferences">Subtitles</Label>
                      <Input id="subtitlePreferences" name="subtitlePreferences" value={formData.subtitlePreferences} onChange={handleChange} className="" placeholder="Alex Hormozi style, clean, captions" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="deliveryFormat">Delivery format</Label>
                      <Input id="deliveryFormat" name="deliveryFormat" value={formData.deliveryFormat} onChange={handleChange} className="" placeholder="4K MP4 (16:9), 1080p Vertical (9:16)" />
                    </div>
                    
                    <div className="space-y-2 md:col-span-2">
                      <Label htmlFor="revisionExpectations">Revisions and turnaround</Label>
                      <Textarea id="revisionExpectations" name="revisionExpectations" value={formData.revisionExpectations} onChange={handleChange} className="min-h-[80px] resize-y" placeholder="Requires 24h turnaround for drafts; expects precise timestamps" />
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <Label htmlFor="additionalPreferences">Any other notes or preferences?</Label>
                      <Textarea id="additionalPreferences" name="additionalPreferences" value={formData.additionalPreferences} onChange={handleChange} className="min-h-[100px] resize-y" placeholder="Channels you like, things to avoid, general vibe you are going for" />
                    </div>
                    
                    <div className="space-y-2">
                      <Label htmlFor="referenceLinks">Reference links</Label>
                      <Textarea id="referenceLinks" name="referenceLinks" value={formData.referenceLinks} onChange={handleChange} className="min-h-[100px] resize-y" placeholder="Add reference video links, inspiration channels" />
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <Label>Reference images and videos</Label>
                      <ReferenceFiles
                        value={formData.attachments}
                        onBusyChange={setUploadingAttachment}
                        upload={(body) =>
                          fetch('/api/public/upload-attachment', {
                            method: 'POST',
                            headers: { Authorization: `Bearer ${token}` },
                            body,
                          })
                        }
                        onAdd={(url) => setFormData((prev) => ({ ...prev, attachments: [...prev.attachments, url] }))}
                        onRemove={(url) => setFormData((prev) => ({ ...prev, attachments: prev.attachments.filter((a) => a !== url) }))}
                      />
                    </div>
                  </div>
                  
                  <div className="flex justify-end pt-6 border-t mt-8">
                    <Button type="submit" disabled={saving || uploadingAttachment} className="">
                      {saving ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Saving
                        </>
                      ) : (
                        'Save profile'
                      )}
                    </Button>
                  </div>
                </CardContent>
              </div>
            </Card>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function ClientProfileOnboardingPage() {
  return (
    <Suspense fallback={
      <div className="flex flex-col items-center justify-center min-h-screen">
        <Loader2 className="w-10 h-10 animate-spin text-primary" />
      </div>
    }>
      <OnboardingForm />
    </Suspense>
  );
}
