import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { Check } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Gender, LookingFor, PetSpecies, Profile } from '../types';
import {
  computeAgeFromDob,
  extractPhoneFromAlias,
  isPhoneAliasEmail,
  normalizeKenyanPhone,
  PET_TRAIT_OPTIONS,
  PRESET_PORTRAITS,
  SUPPORT_EMAIL,
} from '../constants';
import { SafeImage } from './SafeImage';
import { GalleryMediaPicker } from './GalleryMediaPicker';
import { findPhoneLeakError } from '../lib/phoneGuard';

interface OnboardingViewProps {
  user: User;
  onComplete: (profile: Profile) => void;
  onSignOut: () => void;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  user,
  onComplete,
  onSignOut,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Step 1: Owner & Age Confirmation
  const [displayName, setDisplayName] = useState(user.displayName?.slice(0, 60) || '');
  const [dateOfBirth, setDateOfBirth] = useState('1995-06-15');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [gender, setGender] = useState<Gender>('woman');
  const [lookingFor, setLookingFor] = useState<LookingFor>('everyone');
  const [city, setCity] = useState('Kisii, Kenya');
  const [neighborhood, setNeighborhood] = useState('');
  const [preferredTimes, setPreferredTimes] = useState('Weekend mornings & sunset walks');
  const [favoriteSpot, setFavoriteSpot] = useState('Milimani Garden Cafe · Kisii');
  const [bio, setBio] = useState('');

  // Step 2: Pet & Primary Photo
  const [primaryPhotoUrl, setPrimaryPhotoUrl] = useState(PRESET_PORTRAITS[0].url);
  const [customPhotoUrl, setCustomPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [petName, setPetName] = useState('');
  const [petSpecies, setPetSpecies] = useState<PetSpecies>('dog');
  const [petBreed, setPetBreed] = useState('');
  const [petAge, setPetAge] = useState('');
  const [petPersonality, setPetPersonality] = useState<string[]>(['Social', 'Playful']);
  const [petBio, setPetBio] = useState('');
  const [petVaccinated] = useState(true);

  // Step 3: Private Safety Contact
  const [phone, setPhone] = useState(() => extractPhoneFromAlias(user.email));
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [photoPromise, setPhotoPromise] = useState(false);

  const computedAge = computeAgeFromDob(dateOfBirth);

  const toggleTrait = (trait: string) => {
    setPetPersonality((prev) => {
      if (prev.includes(trait)) return prev.filter((t) => t !== trait);
      if (prev.length >= 6) return prev;
      return [...prev, trait];
    });
  };

  const validateStep1 = (): boolean => {
    if (displayName.trim().length < 2) {
      setError('Please enter your display name (at least 2 characters).');
      return false;
    }
    if (!computedAge || computedAge < 18 || computedAge > 100) {
      setError('You must be at least 18 years old to join Gusii Meet.');
      return false;
    }
    if (!ageConfirmed) {
      setError('Please confirm that you are 18 years of age or older.');
      return false;
    }
    if (city.trim().length < 2) {
      setError('Please enter your city.');
      return false;
    }
    if (preferredTimes.trim().length < 2) {
      setError('Please share your preferred playdate time window.');
      return false;
    }
    if (bio.trim().length < 10) {
      setError('Please write a short bio (at least 10 characters).');
      return false;
    }
    const leak = findPhoneLeakError({
      'Display name': displayName,
      City: city,
      Neighborhood: neighborhood,
      'Preferred times': preferredTimes,
      'Favorite spot': favoriteSpot,
      Bio: bio,
    });
    if (leak) {
      setError(leak);
      return false;
    }
    setError('');
    return true;
  };

  const validateStep2 = (): boolean => {
    const activeUrl = customPhotoUrl.trim() || primaryPhotoUrl;
    if (!activeUrl.startsWith('/src/assets/images/') && !activeUrl.startsWith('https://')) {
      setError('Please upload a valid profile photo.');
      return false;
    }
    if (petPersonality.length < 1) {
      setError('Please select at least 1 personality trait.');
      return false;
    }
    const leak = findPhoneLeakError({
      Interests: petBreed,
      'About you (extra)': petBio,
    });
    if (leak) {
      setError(leak);
      return false;
    }
    setError('');
    return true;
  };

  const handleFinish = async () => {
    if (!validateStep1() || !validateStep2() || !computedAge) return;

    const rawPhone = phone.trim();
    const normalizedPhone = rawPhone ? normalizeKenyanPhone(rawPhone) : null;
    if (rawPhone && !normalizedPhone) {
      setError('Enter a valid Kenyan phone number (e.g. 0712345678 or +254712345678), or leave it blank.');
      return;
    }
    
    setSaving(true);
    setError('');

    const finalPhotoUrl = (customPhotoUrl.trim() || primaryPhotoUrl).slice(0, 1000);
    const cleanProfile: Omit<Profile, 'createdAt' | 'updatedAt'> = {
      userId: user.uid,
      displayName: displayName.trim().slice(0, 60),
      age: computedAge,
      ageConfirmed: true,
      gender,
      lookingFor,
      city: city.trim().slice(0, 80),
      ...(neighborhood.trim() ? { neighborhood: neighborhood.trim().slice(0, 80) } : {}),
      preferredTimes: preferredTimes.trim().slice(0, 100),
      ...(favoriteSpot.trim() ? { favoriteSpot: favoriteSpot.trim().slice(0, 100) } : {}),
      bio: bio.trim().slice(0, 500),
      primaryPhotoUrl: finalPhotoUrl,
      petName: displayName.trim().slice(0, 50),
      petSpecies,
      petBreed: (petBreed.trim().length >= 2 ? petBreed.trim().slice(0, 80) : 'Not specified'),
      petAge: String(computedAge),
      petPersonality: petPersonality.slice(0, 6),
      ...(petBio.trim() ? { petBio: petBio.trim().slice(0, 400) } : {}),
      petVaccinated,
      verificationStatus: 'unverified',
      accountStatus: 'active',
      membershipTier: 'free',
      isSampleProfile: false,
      ...(user.emailVerified && user.email?.toLowerCase() === SUPPORT_EMAIL.toLowerCase() ? { isSupport: true } : {}),
    };

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'profiles', user.uid), {
        ...cleanProfile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'userPrivate', user.uid), {
        userId: user.uid,
        email: (isPhoneAliasEmail(user.email) ? `${extractPhoneFromAlias(user.email)}@phone.local` : user.email || 'no-email@local.invalid').slice(0, 120),
        dateOfBirth,
        ...(normalizedPhone ? { phone: normalizedPhone } : {}),
        ...(emergencyContactName.trim()
          ? { emergencyContactName: emergencyContactName.trim().slice(0, 80) }
          : {}),
        ...(emergencyContactPhone.trim()
          ? { emergencyContactPhone: emergencyContactPhone.trim().slice(0, 30) }
          : {}),
        updatedAt: serverTimestamp(),
      });
      if (normalizedPhone) {
        batch.set(doc(db, 'contactCards', user.uid), {
          userId: user.uid,
          phone: normalizedPhone,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setSaving(false);
      onComplete(cleanProfile);
    } catch (err) {
      setSaving(false);
      const rawMsg = err instanceof Error ? err.message : String(err);
      setError('Registration failed: ' + rawMsg);
      console.error('Firestore Error during registration:', {
        operationType: OperationType.WRITE,
        path: `profiles/${user.uid}`,
        error: rawMsg,
      });
    }
  };

  const activePreviewUrl = customPhotoUrl.trim() || primaryPhotoUrl;

  return (
    <div className="min-h-screen bg-[#F0F2F5] text-[#050505]">
      <header className="border-b border-[#E4E6EB] bg-white shadow-xs">
        <div className="max-w-4xl mx-auto px-6 h-16 flex items-center justify-between">
          <span className="font-display text-2xl font-extrabold tracking-tight text-[#1877F2]">
            gusii meet
          </span>
          <button
            onClick={onSignOut}
            className="text-sm font-semibold text-[#65676B] hover:text-[#050505] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10">
        <div className="mb-8">
          <p className="text-xs font-mono font-semibold text-[#1877F2] mb-2 tabular-nums">
            Create your dating profile
          </p>
          <h1 className="font-display text-3xl font-bold text-[#050505] tracking-tight mb-2">
            Join Gusii Meet
          </h1>
          <p className="text-sm text-[#65676B]">
            Create your profile and meet people near you.
          </p>

        </div>

        <div className="bg-white border border-[#E4E6EB] rounded-2xl p-6 sm:p-8 shadow-xs">
          {true && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-1.5">Display name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={60}
                    placeholder="e.g., Maya Chen"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1.5">
                    Date of birth (18+ required)
                  </label>
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2] tabular-nums"
                  />
                  {computedAge !== null && (
                    <p className={`text-xs font-medium mt-1 ${computedAge >= 18 ? 'text-[#1877F2]' : 'text-[#E41E3F]'}`}>
                      {computedAge >= 18 ? `Confirmed age: ${computedAge}` : `Under 18 (${computedAge}) — cannot register`}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-1.5">I am a</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as Gender)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  >
                    <option value="woman">Woman</option>
                    <option value="man">Man</option>
                    <option value="non-binary">Non-binary</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1.5">Looking to meet</label>
                  <select
                    value={lookingFor}
                    onChange={(e) => setLookingFor(e.target.value as LookingFor)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="women">Women</option>
                    <option value="men">Men</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-1.5">City</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    maxLength={80}
                    placeholder="e.g., Kisii, Kenya"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1.5">Neighborhood (optional)</label>
                  <input
                    type="text"
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                    maxLength={80}
                    placeholder="e.g., Milimani"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-1.5">When are you available to meet?</label>
                  <input
                    type="text"
                    value={preferredTimes}
                    onChange={(e) => setPreferredTimes(e.target.value)}
                    maxLength={100}
                    placeholder="e.g., Weekends and evenings"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1.5">Favorite place to meet</label>
                  <input
                    type="text"
                    value={favoriteSpot}
                    onChange={(e) => setFavoriteSpot(e.target.value)}
                    maxLength={100}
                    placeholder="e.g., Milimani Garden Cafe · Kisii"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1.5">About you</label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={500}
                  placeholder="Share what kind of walks, cafes, and connection you're hoping to find..."
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30 focus:border-[#1877F2] resize-none"
                />
              </div>

              <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[#F0F2F5] border border-[#E4E6EB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ageConfirmed}
                  onChange={(e) => setAgeConfirmed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#1877F2]"
                />
                <span className="text-sm text-[#050505]">
                  I confirm that my date of birth is accurate and I am 18 years of age or older.
                </span>
              </label>
            </div>
          )}

          {true && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                <div className="md:col-span-5">
                  <p className="text-sm font-semibold mb-2">Your profile photo</p>
                  <div className="aspect-[3/4] rounded-xl overflow-hidden border border-[#E4E6EB] bg-[#F0F2F5]">
                    <SafeImage src={activePreviewUrl} alt="Your dating profile photo" className="w-full h-full object-cover" fallbackLabel={displayName || 'Your photo'} />
                  </div>
                </div>
                <div className="md:col-span-7 space-y-4">
                  <GalleryMediaPicker uid={user.uid} folder="profiles" mode="photo" value={{ url: customPhotoUrl.trim() || primaryPhotoUrl, mediaType: 'photo' }} onChange={(next) => { if (next?.url) { setPrimaryPhotoUrl(next.url); setCustomPhotoUrl(''); } }} compact showPresets={false} uploadingStateChange={setUploadingPhoto} label="Upload your photo from your gallery or camera" />
                  <div>
                    <label className="block text-sm font-semibold mb-1">Your interests</label>
                    <input type="text" value={petBreed} onChange={(e) => setPetBreed(e.target.value)} maxLength={80} placeholder="e.g. Music, travel, business, nature" className="w-full px-3 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg" />
                  </div>
                </div>
              </div>
              <div>
                <p className="text-sm font-semibold mb-2">Your personality ({petPersonality.length}/6)</p>
                <div className="flex flex-wrap gap-2">
                  {PET_TRAIT_OPTIONS.map((trait) => {
                    const selected = petPersonality.includes(trait);
                    return <button type="button" key={trait} onClick={() => toggleTrait(trait)} className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${selected ? 'bg-[#1877F2] text-white border-[#1877F2]' : 'bg-[#F0F2F5] text-[#65676B] border-[#E4E6EB]'}`}>{trait}</button>;
                  })}
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold mb-1.5">About you (optional)</label>
                <textarea rows={3} value={petBio} onChange={(e) => setPetBio(e.target.value)} maxLength={400} placeholder="Tell other members about yourself and the connection you are looking for." className="w-full px-3.5 py-2 text-sm bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg resize-none" />
              </div>
              <div>
                <label htmlFor="onboarding-kenyan-phone" className="block text-sm font-semibold mb-1.5">
                  Kenyan phone number (optional, kept private)
                </label>
                <div className="flex items-center rounded-lg bg-[#F0F2F5] border border-[#E4E6EB] overflow-hidden focus-within:ring-2 focus-within:ring-[#1877F2]/30 focus-within:border-[#1877F2]">
                  <span className="px-3 py-2.5 text-sm font-mono font-semibold text-[#65676B] border-r border-[#E4E6EB] bg-white/70 shrink-0">
                    +254
                  </span>
                  <input
                    id="onboarding-kenyan-phone"
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (error) setError('');
                    }}
                    maxLength={20}
                    placeholder="712 345 678"
                    className="w-full px-3.5 py-2.5 text-sm bg-transparent focus:outline-none"
                  />
                </div>
                <p className="text-xs text-[#65676B] mt-1">
                  Never shown publicly. Only revealed when someone unlocks direct chat with you. No SMS charges.
                </p>
              </div>
            </div>
          )}

          {error && <div role="alert" className="mt-5 rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-700">{error}</div>}
          <div className="mt-8 pt-5 border-t border-[#E4E6EB] flex items-center justify-between">
            <button
              type="button"
              onClick={handleFinish}
              disabled={saving || uploadingPhoto}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#1877F2] text-white text-sm font-semibold hover:bg-[#166FE5] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'Creating profile...' : uploadingPhoto ? 'Uploading photo...' : 'Create my profile'}
              <Check className="w-4 h-4" />
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};



