import React, { useState } from "react";
import { View, Pressable } from "react-native";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff } from "lucide-react-native";

// Utils
import { getPasswordError } from "@utils/passwordRules";

// Rtk
import { useForgotPasswordMutation, useResetPasswordMutation } from "@api/authApi";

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

const CODE_LENGTH = 8; // as on the server (models/User.js)

// Server errors about fields this screen does not have are shown at the code
const SERVER_ERRORS = { fallbackField: "code", fieldMap: { token: "code", email: "code" } };

// Schema
const schema = z
  .object({
    code: z.string().length(CODE_LENGTH, `Enter the ${CODE_LENGTH} digits from the email`),
    password: z.string().superRefine((password, ctx) => {
      const message = getPasswordError(password);
      if (message) ctx.addIssue({ code: "custom", message });
    }),
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

/** One labelled input with its error text. Further properties go to the text input. */
function ResetField({ control, name, label, error = "", format = (text) => text, slot = null, ...inputProps }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field: { onChange, onBlur, value } }) => (
        <View className="gap-1 mb-4">
          <Text size="sm" bold className="text-white/60 uppercase tracking-widest">
            {label}
          </Text>
          <Input isInvalid={error.length > 0} className="rounded-xl">
            <InputField
              className="text-white"
              value={value}
              onChangeText={(text) => onChange(format(text))}
              onBlur={onBlur}
              {...inputProps}
            />
            {slot}
          </Input>
          {error.length > 0 ? (
            <Text size="xs" className="text-danger">
              {error}
            </Text>
          ) : null}
        </View>
      )}
    />
  );
}

/**
 * Reset Password Screen. Opened with the address the code belongs to.
 */
export default function ResetPasswordScreen({ navigation, route }) {
  const { email } = route.params;
  const [showPassword, setShowPassword] = useState(false);
  const {
    control,
    handleSubmit,
    setError,
    resetField,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { code: "", password: "", confirmPassword: "" },
  });
  const [resetPassword, { isLoading, isSuccess, error }] = useResetPasswordMutation();
  const [sendCode, { isLoading: isSending, isSuccess: isSent, error: sendError }] = useForgotPasswordMutation();
  useFormServerErrors(error, setError, SERVER_ERRORS);
  useFormServerErrors(sendError, setError, SERVER_ERRORS);

  // On success the session starts and the app replaces the auth screens
  function onSubmit({ code, password }) {
    resetPassword({ email, code, password });
  }

  function handleSendAgain() {
    resetField("code");
    sendCode({ email });
  }

  return (
    <AuthScreenLayout centered={false}>
      <AuthBackRow title="Reset Password" onBack={() => navigation.goBack()} />
      <AuthCard>
        <Text size="sm" className="mb-6 text-white/50">
          If {email} is registered, we sent it an email with a code. The code works for 10 minutes.
        </Text>

        <ResetField
          control={control}
          name="code"
          label="Code"
          error={errors.code?.message}
          format={(text) => text.replace(/\D/g, "").slice(0, CODE_LENGTH)}
          placeholder={`${CODE_LENGTH} digits`}
          keyboardType="number-pad"
          autoComplete="one-time-code"
        />
        <ResetField
          control={control}
          name="password"
          label="New password"
          error={errors.password?.message}
          placeholder="At least 12 characters"
          secureTextEntry={!showPassword}
          autoComplete="new-password"
          slot={
            <InputSlot onPress={() => setShowPassword((prev) => !prev)}>
              <AuthIcon Icon={showPassword ? EyeOff : Eye} size={16} />
            </InputSlot>
          }
        />
        <ResetField
          control={control}
          name="confirmPassword"
          label="Confirm new password"
          error={errors.confirmPassword?.message}
          placeholder="Repeat the new password"
          secureTextEntry
          autoComplete="new-password"
        />

        <Button size="lg" onPress={handleSubmit(onSubmit)} disabled={isLoading || isSuccess} className="mt-2 mb-4">
          {isLoading ? <ButtonSpinner /> : <ButtonText>Set new password</ButtonText>}
        </Button>

        <Pressable onPress={handleSendAgain} disabled={isSending} className="py-sm">
          <Text size="sm" bold className="text-primary text-center">
            {isSending ? "Sending…" : "Send a new code"}
          </Text>
        </Pressable>
        {isSent ? (
          <Text size="xs" className="text-success text-center">
            A new code is on its way. The old one no longer works.
          </Text>
        ) : null}
      </AuthCard>
    </AuthScreenLayout>
  );
}
