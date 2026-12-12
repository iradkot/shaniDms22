import React, {FC} from 'react';
import {useRoute} from '@react-navigation/native';
import {Text} from 'react-native';
import {useAddFoodItem} from 'app/hooks/foods/useAddFoodItem';
import {ADD_FOOD_ITEM_SCREEN} from 'app/constants/SCREEN_NAMES';
import {
  useFoodItemSubmission,
  type FoodItemRouteParams,
} from './useFoodItemSubmission';
import FoodItemForm from 'app/components/forms/FoodItemForm/FoodItemForm';
import styled from 'styled-components/native';
import type {ThemeType} from 'app/types/theme';
import Loader from 'app/components/common-ui/Loader/Loader';

const AddFoodItemScreen: FC = () => {
  const route = useRoute();
  const {setFsFoodItems} = (route.params ?? {}) as FoodItemRouteParams;
  const {addFoodItem} = useAddFoodItem();
  const {isLoading, error, onSubmit, submitHandlerRef} = useFoodItemSubmission(
    addFoodItem,
    setFsFoodItems,
    ADD_FOOD_ITEM_SCREEN,
  );

  return (
    <AddFoodItemScreenContainer>
      {error && <Text>{error}</Text>}
      <FoodItemForm onSubmit={onSubmit} submitHandlerRef={submitHandlerRef} />
      {isLoading && <Loader />}
      <AddFoodItemScreenButton
        onPress={() => (isLoading ? null : submitHandlerRef.current?.())}>
        <AddFoodItemScreenButtonText>
          {isLoading ? 'Loading...' : 'Add'}
        </AddFoodItemScreenButtonText>
      </AddFoodItemScreenButton>
    </AddFoodItemScreenContainer>
  );
};

export const AddFoodItemScreenContainer = styled.ScrollView<{theme: ThemeType}>`
  flex: 1;
  background-color: ${({theme}) => theme.backgroundColor};
`;

export const AddFoodItemScreenTitle = styled.Text`
  font-size: 20px;
  font-weight: bold;
  margin: 10px;
`;

export const AddFoodItemScreenButton = styled.TouchableOpacity`
  background-color: #ccc;
  padding: 10px;
  margin: 10px;
  border-radius: 5px;
`;

export const AddFoodItemScreenButtonText = styled.Text`
  font-size: 18px;
  text-align: center;
`;

export default AddFoodItemScreen;
