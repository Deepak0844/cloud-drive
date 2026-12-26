import React from "react";
import { View, Pressable } from "react-native";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Mail } from "lucide-react-native";

// Constants
import { AppScreens } from "@constants/appScreens";

// Rtk
import { useForgotPasswordMutation } from "@api/authApi";

// Hooks
import { useFormServerErrors } from "@shared-hooks";

// Components
import AuthScreenLayout from "@components/auth/AuthScreenLayout";
import AuthBackRow from "@components/auth/AuthBackRow";
import AuthIcon from "@components/auth/AuthIcon";
import AuthCard from "@components/auth/AuthCard";
import { Input, InputField, InputSlot } from "@components/ui/input/Input";
import Button, { ButtonSpinner, ButtonText } from "@components/ui/button/Button";
import Text from "@components/ui/text/Text";

// Schema
const schema = z.object({
  email: z.email("Enter a valid email"),
});

/**
 * Email input form shown before a reset code is sent.
 * @param {object} control - react-hook-form control object
 * @param {object} errors - react-hook-form field errors
 * @param {() => void} [onSubmit=()=>{}] - Pre-bound submit handler from `handleSubmit`
 * @param {boolean} [isLoading=false] - Shows spinner on the submit button while the request is in flight
 * @param {() => void} [onHaveCode=()=>{}] - Handler for the "I already have a code" link
 * @param {() => void} [onBackToSignIn=()=>{}] - Handler for the "Back to sign in" link
 */
function ForgotPasswordForm({
  control = {},
  errors = {},
  onSubmit = () => {},
  isLoading = false,
  onHaveCode = () => {},
  onBackToSignIn = () => {},
}) {
  return (
    <>
      <Text size="sm" className="mb-6 text-white/50">
        Enter your email and we&#39;ll send you a code to set a new password.
      </Text>

      <Controller
        control={control}
        name="email"
        render={({ field: { onChange, onBlur, value } }) => (
          <View className="gap-1 mb-6">
            <Text size="sm" bold className="text-white/60 uppercase tracking-widest">
              Email address
            </Text>
            <Input isInvalid={!!errors.email} className="rounded-xl">
              <InputField
                className="text-white"
                placeholder="email@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
              />
              <InputSlot>
                <AuthIcon Icon={Mail} size={16} />
              </InputSlot>
            </Input>
            {errors.email?.message ? (
              <Text size="xs" className="text-danger">
                {errors.email.message}
              </Text>
            ) : null}
          </View>
        )}
      />

      <Button size="lg" onPress={onSubmit} disabled={isLoading} className="mb-4">
        {isLoading ? <ButtonSpinner /> : <ButtonText>Send code</ButtonText>}
      </Button>

      <Pressable onPress={onHaveCode} className="py-sm">
        <Text size="sm" bold className="text-primary text-center">
          I already have a code
        </Text>
      </Pressable>

      <Pressable onPress={onBackToSignIn} className="py-sm">
        <Text size="sm" bold className="text-primary text-center">
          Back to sign in
        </Text>
      </Pressable>
    </>
  );
}

/**
 * Forgot Password Screen
 */
export default function ForgotPasswordScreen({ navigation }) {
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema) });
  const [forgotPassword, { isLoading, error }] = useForgotPasswordMutation();
  useFormServerErrors(error, setError, { fallbackField: "email" });

  const openReset = ({ email }) => navigation.navigate(AppScreens.RESET_PASSWORD, { email });

  async function onSubmit(data) {
    try {
      await forgotPassword(data).unwrap();
      openReset(data);
    } catch {
      // error surfaced via useFormServerErrors
    }
  }

  return (
    <AuthScreenLayout centered={false}>
      <AuthBackRow title="Reset Password" onBack={() => navigation.goBack()} />
      <AuthCard>
        <ForgotPasswordForm
          control={control}
          errors={errors}
          onSubmit={handleSubmit(onSubmit)}
          isLoading={isLoading}
          onHaveCode={handleSubmit(openReset)}
          onBackToSignIn={() => navigation.goBack()}
        />
      </AuthCard>
    </AuthScreenLayout>
  );
}
