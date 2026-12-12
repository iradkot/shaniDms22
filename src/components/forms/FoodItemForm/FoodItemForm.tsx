import React, {useEffect} from 'react';
import {
  Alert,
  Keyboard,
  TextInput,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  View,
} from 'react-native';
import {PhotoFile} from 'react-native-vision-camera';
import {NavigationProp, useNavigation} from '@react-navigation/native';
import {Controller, useForm} from 'react-hook-form';
import * as S from 'app/components/forms/FoodItemForm/FoodItemForm.styles';
import DateTimePickerCard from 'app/components/forms/DateTimePickerCard';
import {
  FoodItemFormProps,
  InputControllerProps,
} from 'app/components/forms/FoodItemForm/FoodItemForm.types';
import {rules} from 'app/components/forms/rules/FoodItemForm.Rules';
import ImageField from 'app/components/forms/FoodItemForm/components/ImageField';
import type {FoodItemDTO} from 'app/types/food.types';
import {useAppLanguage} from 'app/contexts/AppLanguageContext';
import {t as tr} from 'app/i18n/translations';

type FoodFields = Pick<FoodItemDTO, 'name' | 'carbs' | 'notes'>;

const FoodItemForm = ({
  foodItem,
  onSubmit,
  submitHandlerRef,
}: FoodItemFormProps) => {
  const navigation = useNavigation<NavigationProp<any>>();
  const {language} = useAppLanguage();
  const [photo, setPhoto] = React.useState<
    PhotoFile | {uri: string} | undefined
  >(foodItem?.image ? {uri: foodItem.image} : undefined);
  const [timestamp, setTimestamp] = React.useState(() =>
    foodItem?.timestamp && Number.isFinite(foodItem.timestamp)
      ? foodItem.timestamp
      : Date.now(),
  );

  const {
    control,
    handleSubmit,
    formState: {errors},
  } = useForm<FoodFields>({
    defaultValues: {
      name: foodItem?.name || '',
      carbs: foodItem?.carbs || 0,
      notes: foodItem?.notes || '',
    },
  });

  useEffect(() => {
    const onSubmitForm = async (data: FoodFields) => {
      if (!photo) {
        Alert.alert(
          tr(language, 'foodForm.imageRequiredTitle'),
          tr(language, 'foodForm.imageRequiredBody'),
          [{text: tr(language, 'common.ok'), onPress: () => {}}],
        );
        return;
      }
      if (foodItem) {
        await onSubmit({...foodItem, ...data, timestamp, image: photo});
      } else if ('path' in photo) {
        await onSubmit({...data, timestamp, score: 0, image: photo});
      }
    };
    submitHandlerRef.current = () => handleSubmit(onSubmitForm)();
  }, [
    handleSubmit,
    onSubmit,
    photo,
    submitHandlerRef,
    foodItem,
    timestamp,
    language,
  ]);

  useEffect(() => {
    if (!foodItem) {
      navigation.navigate('CameraScreen', {
        onTakePhoto: (picture: PhotoFile) => setPhoto(picture),
      });
    }
  }, [foodItem, navigation]);

  const nameRef = React.useRef<TextInput>(null!);
  const carbsRef = React.useRef<TextInput>(null!);
  const notesRef = React.useRef<TextInput>(null!);

  const InputComponents: InputControllerProps[] = [
    {
      ref: nameRef,
      name: 'name',
      placeholder: 'Name',
      keyboardType: 'default',
      returnKeyType: 'done',
      onSubmitEditing: () => Keyboard.dismiss(),
      rules: rules.name,
    },
    {
      ref: carbsRef,
      name: 'carbs',
      placeholder: 'Carbs',
      keyboardType: 'numeric',
      returnKeyType: 'next',
      onSubmitEditing: () => notesRef.current?.focus(),
      rules: rules.carbs,
      selectTextOnFocus: true,
    },
  ];

  // Handler invoked when a photo is taken; always a PhotoFile
  const onTakePhoto = (picture: PhotoFile) => {
    setPhoto(picture);
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={{flex: 1}}>
      <ScrollView
        contentContainerStyle={{flexGrow: 1}}
        keyboardShouldPersistTaps="handled">
        <S.Container>
          <ImageField
            photo={photo}
            navigation={navigation}
            onTakePhoto={onTakePhoto}
            {...(foodItem?.image ? {initialSource: {uri: foodItem.image}} : {})}
          />
          <DateTimePickerCard
            initialTimestamp={timestamp}
            onTimestampChange={value => {
              if (Number.isFinite(value) && value > 0) setTimestamp(value);
            }}
          />
          {InputComponents.map((input, i) => (
            <Controller
              key={i}
              control={control}
              render={({field: {onChange, value}}) => (
                <View key={input.name}>
                  <S.FormLabel>{input.placeholder}</S.FormLabel>
                  <S.FormInput
                    ref={input.ref}
                    value={value.toString()}
                    placeholder={input.placeholder}
                    keyboardType={input.keyboardType}
                    returnKeyType={input.returnKeyType}
                    onChangeText={onChange}
                    onSubmitEditing={input.onSubmitEditing}
                    selectTextOnFocus={input.selectTextOnFocus}
                  />
                </View>
              )}
              name={input.name}
              rules={input.rules}
            />
          ))}
          {Object.keys(errors).length > 0 && (
            <S.FormErrorText>
              {Object.values(errors).map(err => err.message)}
            </S.FormErrorText>
          )}
          <S.ButtonContainer>
            <S.SubmitButton onPress={() => submitHandlerRef.current?.()}>
              <S.SubmitButtonText>Submit</S.SubmitButtonText>
            </S.SubmitButton>
          </S.ButtonContainer>
        </S.Container>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

export default FoodItemForm;
